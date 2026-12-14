const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.MY_ROAD_PLAYWRIGHT || 'playwright');
const url = pathToFileURL(path.resolve(__dirname, '..', process.env.MY_ROAD_ENTRY || 'index.html')).href;
const screenshots = fs.mkdtempSync(path.join(os.tmpdir(), 'my-road-browser-'));
const liveHost = 'yeqjjzxopfhtqnbcxqot.supabase.co';

const action = (page, key, value) => page.locator('[data-action="' + key + '"]' + (value == null ? '' : '[data-value="' + value + '"]'));
const picker = (page, name) => page.locator('[data-picker="' + name + '"] [data-picker-trigger]');
const choose = async (page, name, label) => {
  await picker(page, name).click();
  await page.getByRole('option', { name: label, exact: true }).click();
};
const toggle = (page, name) => page.locator('.field-check').filter({ has: page.locator('input[name="' + name + '"]') });
const allowLiveRequests = (context) => context.route('https://**/*', (route) =>
  new URL(route.request().url()).hostname === liveHost ? route.continue() : route.abort());
const viewport = (page) => page.evaluate(() => {
  const body = document.scrollingElement;
  const panel = document.querySelector('.student-body');
  const list = panel?.querySelector('.page-items');
  return {
    bodyHeight: body.scrollHeight - innerHeight,
    bodyWidth: body.scrollWidth - innerWidth,
    panelHeight: panel ? panel.scrollHeight - panel.clientHeight : 0,
    listHeight: list ? list.scrollHeight - list.clientHeight : 0,
  };
});

async function assertFit(page, stage) {
  for (const [width, height] of [[360, 640], [390, 844], [430, 932], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const sizes = await viewport(page);
    assert.ok(Object.values(sizes).every((size) => size <= 1), JSON.stringify({ stage, width, height, ...sizes }));
  }
  await page.setViewportSize({ width: 360, height: 640 });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
}

async function capture(page, name) {
  await page.screenshot({ path: path.join(screenshots, name + '.png') });
}

async function submitYangyangStudent(page, curriculum, { nickname, reason, reverse, present }) {
  assert.deepEqual(await page.evaluate(() => student.activity.curriculum), curriculum);
  await page.locator('[name=nickname]').tap();
  assert.equal(await page.locator('[name=nickname]').evaluate((input) => input === document.activeElement), true);
  await page.locator('[name=nickname]').fill(nickname);
  await page.locator('button[form=join-form]').click();
  await page.locator('[name=career]').fill('환경 연구원');
  const careerView = await page.evaluate(() => ({
    scrollY, height: document.querySelector('.student').getBoundingClientRect().height,
  }));
  await picker(page, 'department').tap();
  const departmentMenu = page.locator('.picker-inline');
  assert.equal(await departmentMenu.evaluate((menu) => getComputedStyle(menu).position), 'static');
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('picker-search')), false);
  assert.equal(await page.evaluate(() => scrollY), careerView.scrollY);
  await departmentMenu.locator('.picker-search').fill('간호');
  await page.getByRole('option', { name: '간호학과', exact: true }).tap();
  await page.locator('[name=reason]').fill(reason);
  assert.equal(await page.locator('#career-form').evaluate((form) => {
    const reason = form.querySelector('textarea');
    return document.activeElement === reason && parseFloat(getComputedStyle(reason).fontSize) >= 16
      && Boolean(reason.compareDocumentPosition(form.querySelector('button[type=submit]')) & Node.DOCUMENT_POSITION_FOLLOWING);
  }), true);
  await page.locator('button[form=career-form]').click();
  for (const [index, term] of curriculum.semesters.entries()) {
    assert.equal(await page.locator('[data-action=student-semester][aria-current]').getAttribute('data-value'), String(index));
    await action(page, 'advance-required').click();
    for (const group of term.groups) {
      const courses = reverse ? group.courses.slice(-group.min) : group.courses.slice(0, group.min);
      for (const course of courses) await action(page, 'pick', course.id).click();
      await action(page, 'advance-electives').click();
    }
  }
  await page.getByRole('button', { name: '검증하기', exact: true }).click();
  await page.locator('dialog').getByRole('button', { name: '확인', exact: true }).click();
  await action(page, 'prepare-submit').click();
  if (present) await action(page, 'presentation-toggle').click();
  await page.getByRole('button', { name: '제출하기', exact: true }).click();
  await page.getByRole('heading', { name: '과목 선택 결과를 제출했어요!' }).waitFor();
  assert.deepEqual(await page.locator('.student-actions button').allTextContents(), ['과목 선택 수정하기', '결과지 이미지 저장']);
}

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.MY_ROAD_CHROMIUM });
  const errors = [];
  let cleanupTeacher;
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });
    await allowLiveRequests(context);
    context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
    const teacher = await context.newPage();
    cleanupTeacher = teacher;
    await teacher.goto(url);
    assert.equal(await teacher.locator('.brand-caption').textContent(), '나만의 선택과목 설계하기');
    assert.equal(await teacher.locator('.landing input').count(), 0);
    const startClass = action(teacher, 'start-class');
    const openSettings = action(teacher, 'open-settings');
    assert.equal((await startClass.textContent()).trim(), '수업 시작하기');
    assert.equal((await openSettings.textContent()).trim(), '설정');
    assert.equal(await teacher.locator('.entry button').count(), 1);
    assert.equal(await teacher.getByRole('button', { name: '진행 중인 수업' }).count(), 0);
    assert.equal(await action(teacher, 'teacher-tab').count(), 0);
    assert.equal((await viewport(teacher)).bodyHeight, 0);
    await capture(teacher, 'teacher-access');
    await assertFit(teacher, 'teacher-main');
    await capture(teacher, 'teacher-access-mobile');
    await teacher.setViewportSize({ width: 1280, height: 720 });
    await startClass.click();
    await teacher.locator('.qr-panel a').waitFor();
    assert.equal(await teacher.locator('dialog[open]').count(), 0);
    assert.ok(await teacher.evaluate(() => teacher.room.curriculum.title === DEFAULT_TEMPLATE.title && teacher.room.allow_presentation && !teacher.room.allow_reflection));
    await capture(teacher, 'teacher-quick-start');
    await action(teacher, 'end-form').click();
    await action(teacher, 'finish-room').click();
    await openSettings.click();
    const classSettings = teacher.locator('[data-form=class-settings]');
    const saveSettings = classSettings.getByRole('button', { name: '기본값 저장' });
    assert.equal(await classSettings.locator('[name=title]').inputValue(), '나만의 선택과목 설계하기');
    assert.equal(await classSettings.locator('[name=templateId]').inputValue(), 'default');
    const yangyangTitle = '양양고등학교 2027학년도 편제표';
    await choose(teacher, 'templateId', yangyangTitle);
    await saveSettings.click();
    await teacher.reload();
    await startClass.click();
    const yangyangLink = await teacher.locator('.qr-panel a').getAttribute('href');
    if (process.env.MY_ROAD_QR_DECODER) {
      await teacher.addScriptTag({ path: process.env.MY_ROAD_QR_DECODER });
      const decodeVisibleQr = () => teacher.locator('.qr-image').evaluate(async (image) => {
        await image.decode();
        return [Math.round(image.getBoundingClientRect().width), image.naturalWidth].map((width) => {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = width;
          const context = canvas.getContext('2d');
          context.imageSmoothingEnabled = false;
          context.drawImage(image, 0, 0, width, width);
          const pixels = context.getImageData(0, 0, width, width);
          return { width, link: jsQR(pixels.data, width, width)?.data };
        });
      });
      const decoded = await decodeVisibleQr();
      assert.ok(decoded.every(({ link }) => link === yangyangLink), JSON.stringify(decoded));
      await teacher.setViewportSize({ width: 390, height: 700 });
      const mobileQr = await decodeVisibleQr();
      assert.ok(mobileQr.every(({ link }) => link === yangyangLink), JSON.stringify(mobileQr));
      await teacher.setViewportSize({ width: 1280, height: 720 });
    }
    const yangyang = await teacher.evaluate(() => teacher.room.curriculum);
    assert.equal(yangyang.title, yangyangTitle);
    assert.deepEqual(yangyang.semesters.map((semester) => semester.required.length), [11, 11, 4, 4, 6, 3]);
    assert.deepEqual(yangyang.semesters.map((semester) => semester.groups.map((group) => group.min)), [[], [], [3, 1], [3, 1], [5], [8]]);
    const otherDevices = await Promise.all([390, 320].map((width) => browser.newContext({
      viewport: { width, height: 700 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
    })));
    try {
      await Promise.all(otherDevices.map(allowLiveRequests));
      const [invitedStudent, secondStudent] = await Promise.all(otherDevices.map((device) => device.newPage()));
      await Promise.all([invitedStudent, secondStudent].map((page) => page.goto(yangyangLink)));
      await teacher.getByText('닉네임 입력 중', { exact: true }).nth(1).waitFor({ timeout: 3000 });
      await Promise.all([
        submitYangyangStudent(invitedStudent, yangyang, {
          nickname: '양양 탐험가', reason: '지역의 자연환경을 연구하고 싶어요.', present: true,
        }),
        submitYangyangStudent(secondStudent, yangyang, {
          nickname: '양양 관찰자', reason: '바다와 산의 생태가 궁금해요.', reverse: true, present: true,
        }),
      ]);
      const [yangyangImage] = await Promise.all([
        invitedStudent.waitForEvent('download'), action(invitedStudent, 'export-student-image').click(),
      ]);
      await yangyangImage.saveAs(path.join(screenshots, 'yangyang-result-sheet.png'));
      await action(teacher, 'view-response').nth(1).waitFor({ timeout: 3000 });
      const students = await teacher.evaluate(() => teacher.students);
      assert.deepEqual(students.map((row) => row.submission.reason).sort(), ['바다와 산의 생태가 궁금해요.', '지역의 자연환경을 연구하고 싶어요.']);
      assert.notDeepEqual(students[0].submission.picks, students[1].submission.picks);
      assert.ok(students.every((row) => row.present));
      await teacher.emulateMedia({ reducedMotion: 'no-preference' });
      await action(teacher, 'draw-form').click();
      await teacher.getByRole('button', { name: '추첨하기' }).click();
      await teacher.locator('dialog[data-layout=drawing]').waitFor();
      await teacher.getByRole('button', { name: '뒤로가기' }).click();
      await teacher.waitForFunction(() => !drawInProgress);
      assert.deepEqual(await teacher.evaluate(() => teacher.room.presentation_order), []);
      await action(teacher, 'draw-form').click();
      await teacher.locator('dialog input[name=count]').fill('2');
      await teacher.getByRole('button', { name: '추첨하기' }).click();
      const drawResults = teacher.getByRole('dialog', { name: '발표자 선정 결과' });
      await drawResults.waitFor();
      const remotePresentation = teacher.getByRole('dialog', { name: '선택과목 발표' });
      assert.equal(await remotePresentation.count(), 0);
      const ranks = drawResults.locator('.draw-result-row');
      const drawn = await ranks.locator('strong').allTextContents();
      assert.deepEqual([...drawn].sort(), ['양양 관찰자', '양양 탐험가']);
      assert.deepEqual(await ranks.locator('.draw-result-rank').allTextContents(), ['1번째', '2번째']);
      assert.deepEqual(await ranks.evaluateAll((rows) => rows.map((row) => {
        const style = getComputedStyle(row);
        return [style.animationName, style.animationDelay];
      })), [['draw-result-reveal', '0s'], ['draw-result-reveal', '0.085s']]);
      await ranks.evaluateAll((rows) => Promise.all(rows.flatMap((row) => row.getAnimations().map((animation) => animation.finished))));
      await capture(teacher, 'teacher-draw-results');
      await teacher.setViewportSize({ width: 390, height: 640 });
      assert.ok(await drawResults.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth));
      await teacher.setViewportSize({ width: 1280, height: 720 });
      await drawResults.getByRole('button', { name: '발표 시작하기' }).click();
      await remotePresentation.waitFor();
      assert.equal(await remotePresentation.locator('.presentation-name').textContent(), drawn[0]);
      await remotePresentation.getByRole('button', { name: '희망 진로' }).click();
      assert.match(await remotePresentation.locator('#presentation-answer').textContent(), /환경 연구원/);
      await remotePresentation.getByRole('button', { name: '다음 학생' }).click();
      assert.equal(await remotePresentation.locator('.presentation-name').textContent(), drawn[1]);
      assert.ok(await remotePresentation.locator('#presentation-answer').isHidden());
      await remotePresentation.getByRole('button', { name: '뒤로가기' }).click();
      await drawResults.waitFor();
      assert.deepEqual(await ranks.locator('strong').allTextContents(), drawn);
      await drawResults.getByRole('button', { name: '뒤로가기' }).click();
      assert.ok(await teacher.locator('.room .qr-panel').isVisible());
      await teacher.emulateMedia({ reducedMotion: 'reduce' });
      await invitedStudent.reload();
      await invitedStudent.getByRole('heading', { name: '과목 선택 결과를 제출했어요!' }).waitFor();
      await invitedStudent.goto(url);
      await invitedStudent.getByRole('heading', { name: '과목 선택 결과를 제출했어요!' }).waitFor();
      await teacher.reload();
      await action(teacher, 'view-response').nth(1).waitFor();
      assert.ok(await action(teacher, 'present').isVisible());
    } finally {
      await Promise.all(otherDevices.map((device) => device.close()));
    }
    await action(teacher, 'end-form').click();
    await action(teacher, 'finish-room').click();
    await openSettings.click();
    await choose(teacher, 'templateId', '원주여자고등학교 2026학년도 편제표');
    await saveSettings.click();
    await capture(teacher, 'teacher-settings');
    await action(teacher, 'teacher-tab', 'templates').click();
    assert.match(await teacher.locator('.template h2').first().textContent(), /원주여자고등학교/);
    assert.equal((await viewport(teacher)).bodyHeight, 0);
    await capture(teacher, 'teacher-default');

    await action(teacher, 'edit-template', 'default').click();
    const coursesDialog = teacher.locator('dialog');
    const courseRows = coursesDialog.locator('.course-editor-row');
    const applyCourses = coursesDialog.getByRole('button', { name: '적용', exact: true });
    await action(teacher, 'edit-group', 'required').click();
    const originalRequired = await teacher.evaluate(() => DEFAULT_TEMPLATE.semesters[0].required);
    assert.deepEqual(await courseRows.locator('[name=subject]').evaluateAll((inputs) => inputs.map((input) => input.value)), originalRequired.map((course) => course.name));
    assert.equal(await coursesDialog.locator('textarea').count(), 0);
    await capture(teacher, 'teacher-course-editor');
    await action(teacher, 'append-subject').click();
    assert.equal(await courseRows.count(), originalRequired.length + 1);
    const newRequired = courseRows.last();
    const newCourseName = newRequired.getByRole('combobox', { name: '과목명' });
    assert.ok(await newCourseName.evaluate((element) => document.activeElement === element));
    await newRequired.getByRole('spinbutton', { name: '학점' }).fill('2');
    await applyCourses.click();
    assert.match(await coursesDialog.locator('.form-error').textContent(), /과목명을 입력/);
    await newCourseName.fill('미래 탐구 프로젝트');
    await newCourseName.press('Enter');
    assert.ok(await coursesDialog.isVisible());
    await courseRows.nth(originalRequired.length - 1).getByRole('button', { name: '이 과목 삭제' }).click();
    await applyCourses.click();
    const editedRequired = await teacher.evaluate(() => teacher.editor.semesters[0].required);
    assert.deepEqual(editedRequired.slice(0, -1), originalRequired.slice(0, -1));
    assert.equal(editedRequired.at(-1).name, '미래 탐구 프로젝트');
    assert.equal(editedRequired.at(-1).credits, 2);
    await action(teacher, 'edit-group', 'required').click();
    assert.equal(await courseRows.count(), originalRequired.length);
    assert.equal(await courseRows.last().getByRole('spinbutton', { name: '학점' }).inputValue(), '2');
    await teacher.setViewportSize({ width: 320, height: 568 });
    assert.ok(await coursesDialog.evaluate((element) => element.scrollWidth <= element.clientWidth));
    await teacher.setViewportSize({ width: 1280, height: 720 });
    await action(teacher, 'close-dialog').click();

    await action(teacher, 'teacher-semester', '2').click();
    assert.equal(await teacher.locator('.cards .template').count(), 4);
    await action(teacher, 'edit-group', '').click();
    await teacher.locator('dialog button[type=submit]').click();
    assert.match(await teacher.locator('dialog .form-error').textContent(), /과목군 이름/);
    assert.equal(await teacher.locator('dialog [name=name]').getAttribute('aria-invalid'), 'true');
    await teacher.locator('dialog [name=name]').fill('추가 선택');
    await teacher.getByRole('button', { name: '최소 선택 줄이기' }).click();
    assert.equal(await teacher.locator('dialog [name=min]').inputValue(), '0');
    await teacher.locator('dialog [name=subject]').fill('보건');
    await teacher.getByRole('option', { name: /^보건(?:\s|$)/ }).first().click();
    await action(teacher, 'append-subject').click();
    assert.equal(await courseRows.count(), 2);
    await courseRows.last().getByRole('button', { name: '이 과목 삭제' }).click();
    await teacher.locator('dialog button[type=submit]').click();
    await teacher.locator('#editor [name=title]').fill('원주여고 수업 사본');
    await action(teacher, 'submit-editor').click();
    await teacher.getByRole('heading', { name: '원주여고 수업 사본', exact: true }).waitFor();
    assert.equal(await teacher.evaluate(() => window.localStorage.getItem('my-road-demo-v1') !== null && JSON.parse(window.localStorage.getItem('my-road-demo-v1')).templates[0].semesters[2].groups.length), 4);
    assert.deepEqual(await teacher.evaluate(() => JSON.parse(window.localStorage.getItem('my-road-demo-v1')).templates[0].semesters[0].required), editedRequired);
    await action(teacher, 'teacher-tab', 'settings').click();
    assert.equal(await teacher.locator('select,datalist').count(), 0);
    const mode = picker(teacher, 'mode');
    await mode.press('ArrowDown');
    await capture(teacher, 'teacher-custom-menu');
    await mode.press('Escape');
    assert.equal(await teacher.getByRole('listbox').count(), 0);
    assert.ok(await classSettings.isVisible());
    await mode.press('ArrowDown');
    await mode.press('End');
    await mode.press('Enter');
    assert.ok(await teacher.locator('[data-mission]').isVisible());
    await classSettings.locator('[name=career]').fill('간호사');
    await picker(teacher, 'university').click();
    await teacher.locator('.picker-search').fill('강원');
    await teacher.getByRole('option', { name: '강원대', exact: true }).click();
    await choose(teacher, 'department', '간호학과');
    await choose(teacher, 'templateId', '원주여고 수업 사본');
    await classSettings.locator('[name=title]').fill('기본값 확인 수업');
    await toggle(teacher, 'presentation').click();
    await toggle(teacher, 'reflection').click();
    await saveSettings.click();
    await teacher.reload();
    await startClass.click();
    await teacher.locator('.qr-panel a').waitFor();
    assert.equal(await teacher.locator('dialog[open]').count(), 0);
    assert.equal(await action(teacher, 'teacher-tab').count(), 0);
    const presetRoom = await teacher.evaluate(() => teacher.room);
    assert.equal(presetRoom.title, '기본값 확인 수업');
    assert.equal(presetRoom.curriculum.title, '원주여고 수업 사본');
    assert.equal(await teacher.locator('.room .qr-image').count(), 1);
    assert.ok(new URL(await teacher.locator('.room .qr-panel a').getAttribute('href')).searchParams.has('join'));
    assert.deepEqual(presetRoom.curriculum.semesters[0].required, editedRequired);
    assert.deepEqual(presetRoom.mission, { career: '간호사', university: '강원대', department: '간호학과', reason: '' });
    assert.equal(presetRoom.allow_presentation, false);
    assert.equal(presetRoom.allow_reflection, true);
    await action(teacher, 'end-form').click();
    await action(teacher, 'finish-room').click();
    await startClass.waitFor();
    await openSettings.press('Enter');
    assert.equal(await classSettings.locator('[name=title]').inputValue(), '기본값 확인 수업');
    assert.ok(await classSettings.locator('[name=reflection]').isChecked());
    await choose(teacher, 'mode', '학생이 진로 선택');
    assert.ok(await teacher.locator('[data-mission]').isHidden());
    await choose(teacher, 'templateId', '원주여자고등학교 2026학년도 편제표');
    await toggle(teacher, 'presentation').click();
    await classSettings.locator('[name=title]').fill('나만의 고등학교 설계하기');
    await saveSettings.click();
    await action(teacher, 'leave-teacher').click();
    await startClass.click();
    const studentUrl = await teacher.locator('.qr-panel a').getAttribute('href');
    const params = new URL(studentUrl).searchParams;
    assert.match(params.get('join'), /^[a-f0-9]{32}$/);
    assert.equal(params.has('key'), false);
    assert.doesNotMatch(await teacher.locator('.qr-panel').textContent(), /코드|[0-9]{6}/);
    assert.equal(await picker(teacher, 'open-through').count(), 0);
    assert.ok(await teacher.locator('.qr-image').evaluate(async (image) => { await image.decode(); return image.naturalWidth > 100; }));
    await capture(teacher, 'teacher-qr');
    await action(teacher, 'enlarge-qr').click();
    await action(teacher, 'close-dialog').click();

    const student = await context.newPage();
    await student.setViewportSize({ width: 360, height: 640 });
    await student.goto(studentUrl);
    assert.equal(await action(student, 'start-class').count(), 0);
    assert.equal(await action(student, 'open-settings').count(), 0);
    assert.equal(await student.locator('.student-brand > .small').textContent(), '나만의 선택과목 설계하기');
    await assertFit(student, 'join');
    await student.locator('[name=nickname]').fill('미래 탐험가');
    await student.locator('button[form=join-form]').click();
    await teacher.getByRole('region', { name: '참여 중', exact: true }).getByText('미래 탐험가').waitFor({ timeout: 4000 });
    const originalRoster = await teacher.locator('.roster-groups').elementHandle();
    assert.deepEqual(await student.locator('#career-form input:not([type=checkbox]), #career-form textarea').evaluateAll((inputs) => inputs.map((input) => input.name)), ['career', 'department', 'reason']);
    const careerCheck = student.locator('[name=careerExploring]');
    const departmentCheck = student.locator('[name=departmentExploring]');
    assert.equal(await careerCheck.isChecked(), false);
    assert.equal(await departmentCheck.isChecked(), false);
    await student.locator('button[form=career-form]').click();
    assert.match(await student.locator('#career-form .form-error').textContent(), /탐색 중/);
    const career = student.locator('[name=career]');
    const department = student.locator('[name=department]');
    const departmentPicker = picker(student, 'department');
    const reason = '환자가 안심할 수 있게 돕고 싶어요.';
    await student.locator('[name=reason]').fill(reason);
    await student.reload();
    await student.locator('#career-form').waitFor();
    assert.equal(await student.locator('[name=reason]').inputValue(), reason);
    await student.waitForFunction(() => student.participant?.draft.reason, null, { timeout: 4000 });
    assert.ok(await originalRoster.evaluate((element) => element.isConnected));
    await career.fill('탐색 중');
    await student.locator('button[form=career-form]').click();
    await action(student, 'required-step').waitFor();
    await action(student, 'stage', '1').click();
    assert.equal(await careerCheck.isChecked(), false);
    assert.equal(await career.inputValue(), '탐색 중');
    assert.equal(await student.locator('[name=reason]').inputValue(), reason);
    await career.fill('간호사');
    await toggle(student, 'careerExploring').click();
    assert.equal(await career.inputValue(), '탐색 중');
    assert.ok(await career.isDisabled());
    assert.ok(await departmentPicker.isEnabled());
    await toggle(student, 'careerExploring').click();
    assert.equal(await career.inputValue(), '간호사');
    await toggle(student, 'departmentExploring').click();
    assert.equal(await departmentPicker.textContent().then((label) => label.trim()), '탐색 중');
    assert.ok(await departmentPicker.isDisabled());
    assert.ok(await career.isEnabled());
    await toggle(student, 'careerExploring').click();
    await student.locator('button[form=career-form]').click();
    await action(student, 'required-step').waitFor();
    await action(student, 'stage', '1').click();
    assert.ok(await careerCheck.isChecked());
    assert.ok(await departmentCheck.isChecked());
    await departmentCheck.press('Space');
    assert.ok(await departmentPicker.isEnabled());
    assert.ok(await career.isDisabled());
    await toggle(student, 'careerExploring').click();
    await career.fill('간호사');
    await departmentPicker.click();
    const departmentSearch = student.getByRole('combobox', { name: '희망 학과 검색', exact: true });
    assert.ok(await departmentSearch.evaluate((element) => document.activeElement === element));
    await departmentSearch.fill('등록되지 않은 학과');
    assert.ok(await student.getByText('일치하는 항목이 없어요.', { exact: true }).isVisible());
    assert.equal(await department.inputValue(), '');
    await departmentSearch.fill('간호');
    await capture(student, 'student-department-search');
    await student.getByRole('option', { name: '간호학과', exact: true }).click();
    assert.equal(await department.inputValue(), '간호학과');
    await toggle(student, 'departmentExploring').click();
    await toggle(student, 'departmentExploring').click();
    assert.equal(await department.inputValue(), '간호학과');
    await assertFit(student, 'career');
    await student.locator('button[form=career-form]').click();
    const semesters = await student.evaluate(() => DEFAULT_TEMPLATE.semesters);
    const list = student.locator('.course-list');
    assert.deepEqual(await list.locator('.course-row strong').allTextContents(), semesters[0].required.map((course) => course.name));
    assert.equal(await list.evaluate((element) => getComputedStyle(element).overflowY), 'visible');
    await student.setViewportSize({ width: 320, height: 568 });
    const sizes = await viewport(student);
    assert.ok(sizes.bodyHeight > 0 && sizes.bodyWidth <= 1 && sizes.panelHeight <= 1);
    const confirmRequired = action(student, 'advance-required');
    assert.ok(await confirmRequired.evaluate((element) => element.getBoundingClientRect().top >= innerHeight));
    await confirmRequired.scrollIntoViewIfNeeded();
    assert.ok(await student.evaluate(() => scrollY > 0));
    assert.ok(await list.locator('.course-row').last().evaluate((element) => element.getBoundingClientRect().bottom <= innerHeight));
    assert.equal(await student.locator('.required-navigator').evaluate((element) => element.getBoundingClientRect().top), 0);
    await capture(student, 'student-required-scroll');
    await student.setViewportSize({ width: 360, height: 640 });
    await student.evaluate(() => scrollTo(0, 0));
    assert.equal(await student.locator('.stage [role=combobox]').count(), 0);
    await student.getByRole('button', { name: '공통국어1 과목 설명' }).click();
    const guide = student.locator('.course-guide');
    await guide.locator('.guide-facts').waitFor();
    assert.equal(await student.locator('#dialog-title').textContent(), '공통국어1');
    assert.match(await guide.textContent(), /공통과목/);
    assert.match(await guide.textContent(), /대화의 원리 고려하여 대화하기/);
    assert.match(await guide.textContent(), /왜 누구나 이 과목을 배워야 하나요/);
    assert.ok(await student.locator('dialog').evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return rect.left === 0 && rect.right === innerWidth && element.scrollWidth <= element.clientWidth;
    }));
    await capture(student, 'student-course-details');
    await action(student, 'close-dialog').click();

    for (let index = 0; index < semesters.length; index++) {
      const term = semesters[index];
      assert.equal(await student.locator('[data-action=student-semester][aria-current]').getAttribute('data-value'), String(index));
      assert.equal(await action(student, 'required-step').getAttribute('aria-current'), 'step');
      assert.ok(await action(student, 'elective-step').isDisabled());
      assert.deepEqual(await list.locator('.course-row strong').allTextContents(), term.required.map((course) => course.name));
      assert.equal(await student.locator('.stage .pagination').count(), 0);
      assert.match(await confirmRequired.textContent(), /필수과목 확인 완료/);
      await confirmRequired.click();
      assert.equal(await student.evaluate(() => scrollY), 0);
      if (term.groups.length) {
        if (index === 2) {
          await action(student, 'stage', '1').click();
          await student.locator('button[form=career-form]').click();
          assert.equal(await student.locator('[data-action=student-semester][aria-current]').getAttribute('data-value'), '2');
          await action(student, 'elective-step').click();
        }
        assert.equal(await action(student, 'elective-step').getAttribute('aria-current'), 'step');
        await action(student, 'advance-electives').click();
        const error = student.locator('.student-actions .form-error');
        assert.ok(await error.textContent());
        assert.ok(await error.evaluate((element) => {
          const { top, bottom, height } = element.getBoundingClientRect();
          return height > 0 && top >= 0 && bottom <= innerHeight;
        }));
      }
      for (const [groupIndex, group] of term.groups.entries()) {
        assert.equal(await student.locator('.course-heading h2').textContent(), group.name);
        assert.equal(await action(student, 'elective-group').count(), term.groups.length);
        const currentGroup = action(student, 'elective-group', String(groupIndex));
        assert.equal(await currentGroup.getAttribute('aria-current'), 'step');
        assert.equal(await currentGroup.locator('.nav-status').textContent(), group.min + '개 남음');
        const nextOption = action(student, 'advance-electives');
        if (groupIndex < term.groups.length - 1) assert.equal((await nextOption.textContent()).trim(), '다음 옵션');
        assert.equal(await list.locator('.course-row').count(), group.courses.length);
        assert.equal(await student.locator('.stage .pagination').count(), 0);
        if (index === 2 && groupIndex === 0) {
          assert.equal(await list.evaluate((element) => getComputedStyle(element).overflowY), 'visible');
          const sizes = await viewport(student);
          assert.ok(sizes.bodyHeight > 0 && sizes.bodyWidth <= 1 && sizes.panelHeight <= 1);
          const footerFits = () => student.locator('.student-actions').evaluate((element) => {
            const { top, bottom } = element.getBoundingClientRect();
            return top >= 0 && bottom <= innerHeight;
          });
          assert.ok(await footerFits());
          const lastCourse = action(student, 'pick', group.courses.at(-1).id);
          await lastCourse.scrollIntoViewIfNeeded();
          const scroll = await student.evaluate(() => scrollY);
          assert.ok(scroll > 0);
          assert.ok(await footerFits());
          assert.equal(await currentGroup.evaluate((element) => element.parentElement.getBoundingClientRect().top), 0);
          const button = await lastCourse.elementHandle();
          await lastCourse.click();
          assert.ok(await button.evaluate((element) => element.isConnected && document.activeElement === element));
          assert.ok(await lastCourse.evaluate((element) => element.getAttribute('aria-pressed') === 'true'));
          assert.equal(await currentGroup.locator('.nav-status').textContent(), (group.min - 1) + '개 남음');
          assert.equal(await student.evaluate((old) => scrollY === Math.min(old, document.scrollingElement.scrollHeight - innerHeight), scroll), true);
          await capture(student, 'student-electives-scroll');
          await lastCourse.press('Space');
          assert.ok(await button.evaluate((element) => element.isConnected && element.getAttribute('aria-pressed') === 'false'));
          await currentGroup.click();
          assert.ok(await button.evaluate((element) => element.isConnected));
          assert.ok(await student.evaluate(() => scrollY > 0));
        }
        const targets = group.courses.slice(0, group.min);
        const chemistry = group.courses.find((course) => course.name === '화학');
        if (chemistry && group.min && !targets.includes(chemistry)) targets[targets.length - 1] = chemistry;
        for (const course of targets) await action(student, 'pick', course.id).click();
        assert.equal(await currentGroup.locator('.nav-status').textContent(), group.min === group.max ? '선택 완료' : (group.max - group.min) + '개 더 가능');
        if (index === 3 && groupIndex === 1) {
          const selected = action(student, 'pick', targets[0].id);
          const alternative = group.courses.find((course) => course.id !== targets[0].id);
          const unselected = action(student, 'pick', alternative.id);
          const unselectedButton = await unselected.elementHandle();
          const rowColor = () => unselected.evaluate((element) => getComputedStyle(element.closest('.course-row')).backgroundColor);
          assert.ok(await selected.isEnabled());
          assert.ok(await unselected.isDisabled());
          assert.ok(await action(student, 'course-detail', alternative.id).isEnabled());
          const disabledColor = await rowColor();
          await selected.click();
          assert.ok(await unselected.isEnabled());
          assert.notEqual(await rowColor(), disabledColor);
          assert.ok(await unselectedButton.evaluate((element) => element.isConnected));
          await unselected.click();
          assert.ok(await selected.isDisabled());
          await unselected.click();
          await selected.click();
          assert.ok(await unselected.isDisabled());
          assert.equal(await rowColor(), disabledColor);
          await assertFit(student, 'electives');
          await capture(student, 'student-electives');
        }
        if (index === 2 && groupIndex === 0) {
          const listElement = await list.elementHandle();
          const footerButton = await nextOption.elementHandle();
          const navigatorButton = await currentGroup.elementHandle();
          const currentCourse = await action(student, 'pick', group.courses[0].id).elementHandle();
          await student.evaluate(() => scrollTo(0, document.scrollingElement.scrollHeight));
          await nextOption.click();
          assert.ok(await listElement.evaluate((element) => element.isConnected));
          assert.ok(await footerButton.evaluate((element) => element.isConnected));
          assert.ok(await navigatorButton.evaluate((element) => element.isConnected && !element.hasAttribute('aria-current')));
          assert.equal(await currentCourse.evaluate((element) => element.isConnected), false);
          assert.equal(await student.locator('#course-list-title').textContent(), term.groups[1].name);
          await currentGroup.click();
          await action(student, 'elective-group', '1').click();
          assert.equal(await student.evaluate(() => scrollY), 0);
        } else await action(student, 'advance-electives').click();
      }
    }

    const resultGroups = student.locator('.result-groups');
    const results = await student.evaluate(() => allSelected(student.activity, student.draft));
    const categories = [...new Set(results.map((course) => course.category || '기타'))];
    assert.deepEqual(await resultGroups.locator('summary strong').allTextContents(), categories);
    assert.equal(await resultGroups.locator('details[open]').count(), 0);
    assert.equal(await student.locator('.stage .pagination').count(), 0);
    const firstGroup = resultGroups.locator('details').first();
    const firstCategory = await firstGroup.elementHandle();
    const firstSummary = firstGroup.locator('summary');
    const firstList = firstGroup.locator('ul');
    assert.ok(await firstList.isHidden());
    await firstSummary.press('Enter');
    assert.ok(await firstList.isVisible());
    assert.deepEqual(await firstList.locator('li strong').allTextContents(), results.filter((course) => course.category === categories[0]).map((course) => course.name));
    await resultGroups.locator('summary').nth(1).click();
    assert.equal(await resultGroups.locator('details[open]').count(), 2);
    await firstSummary.click();
    assert.ok(await firstList.isHidden());
    assert.equal(await resultGroups.locator('details[open]').count(), 1);
    await firstSummary.click();
    await capture(student, 'student-result-groups');
    await student.setViewportSize({ width: 320, height: 568 });
    assert.ok(await firstCategory.evaluate((element) => element.isConnected && element.open));
    const resultViewport = await viewport(student);
    assert.ok(resultViewport.bodyHeight > 0 && resultViewport.bodyWidth <= 1 && resultViewport.panelHeight <= 1);
    assert.equal(await resultGroups.evaluate((element) => getComputedStyle(element).overflowY), 'visible');
    await resultGroups.locator('summary').last().scrollIntoViewIfNeeded();
    assert.ok(await student.evaluate(() => scrollY > 0));
    const verifyButton = student.getByRole('button', { name: '검증하기', exact: true });
    assert.ok(await verifyButton.evaluate((element) => element.getBoundingClientRect().bottom <= innerHeight));
    await student.setViewportSize({ width: 360, height: 640 });
    await student.evaluate(() => scrollTo(0, 0));
    await action(student, 'result-sort', 'semester').click();
    assert.equal(await resultGroups.locator('details').count(), 6);
    await action(student, 'result-sort', 'category').click();
    assert.deepEqual(await resultGroups.locator('summary strong').allTextContents(), categories);
    assert.equal(await student.getByText('진로 연결', { exact: true }).count(), 0);
    const confirmation = student.getByRole('dialog', { name: '내 선택을 확인했어요' });
    const highlightKey = student.locator('.result-highlight-key');
    assert.ok(await highlightKey.isHidden());
    await resultGroups.locator('summary').first().click();
    const openGroup = await resultGroups.locator('details[open]').elementHandle();
    await verifyButton.click();
    assert.ok(await confirmation.isVisible());
    assert.match(await confirmation.textContent(), /간호학과 반영과목/);
    await confirmation.getByRole('button', { name: '확인', exact: true }).click();
    assert.ok(await confirmation.isHidden());
    assert.ok(await openGroup.evaluate((element) => element.isConnected && element.open));
    await action(student, 'stage', '2').click();
    await action(student, 'student-semester', '2').click();
    await action(student, 'elective-step').click();
    const pickedCourse = student.locator('[data-action=pick][aria-pressed=true]').first();
    const pickedId = await pickedCourse.getAttribute('data-value');
    await pickedCourse.click();
    assert.ok(await action(student, 'stage', '3').isDisabled());
    assert.ok(await action(student, 'stage', '4').isDisabled());
    assert.ok(await action(student, 'student-semester', '3').isDisabled());
    await action(student, 'pick', pickedId).click();
    await action(student, 'elective-group', '2').click();
    await action(student, 'advance-electives').click();
    await action(student, 'stage', '3').click();
    await verifyButton.click();
    assert.ok(await confirmation.isVisible());
    assert.match(await confirmation.locator('.verification-group').first().textContent(), /선택한 반영과목.*화학/s);
    assert.match(await confirmation.locator('.verification-group.missing').textContent(), /미선택한 반영과목/);
    const dbSubjects = await student.evaluate(() => [...new Set(recommendations.filter((row) => row.department === '간호학과').flatMap((row) => row.subjects))]);
    assert.deepEqual(await confirmation.getByRole('list', { name: '간호학과 반영과목 전체 목록' }).locator('li').allTextContents(), dbSubjects);
    assert.deepEqual(await confirmation.locator('.verification-group h3').allTextContents(), ['잘 골랐어요!', '빠뜨렸어요!']);
    const offered = new Set(semesters.flatMap((semester) => [...semester.required, ...semester.groups.flatMap((group) => group.courses)]).map((course) => course.name));
    const chosen = new Set(results.map((course) => course.name));
    const expected = [
      dbSubjects.filter((name) => chosen.has(name)),
      dbSubjects.filter((name) => offered.has(name) && !chosen.has(name)),
      dbSubjects.filter((name) => !offered.has(name)),
    ].filter((names) => names.length);
    const checkedSubjects = (await confirmation.locator('.verification-group p').allTextContents()).map((text) => text.split(' · '));
    assert.deepEqual(checkedSubjects, expected);
    assert.deepEqual(await confirmation.locator('.highlight-reflected').allTextContents(), expected[0]);
    await capture(student, 'student-reflected-subjects');
    await confirmation.getByRole('button', { name: '확인', exact: true }).click();
    const relatedSubjects = await student.evaluate(() => RELATED_SUBJECTS.entries.find((entry) => entry.department === '간호학과').subjects);
    const reflectedNames = results.filter((course) => dbSubjects.includes(course.name)).map((course) => course.name).sort();
    const relatedNames = results.filter((course) => relatedSubjects.includes(course.name) && !dbSubjects.includes(course.name)).map((course) => course.name).sort();
    const reflectedRows = resultGroups.locator('li[data-match=reflected]');
    const relatedRows = resultGroups.locator('li[data-match=related]');
    assert.deepEqual((await reflectedRows.locator('strong').allTextContents()).sort(), reflectedNames);
    assert.deepEqual((await relatedRows.locator('strong').allTextContents()).sort(), relatedNames);
    assert.ok(reflectedNames.includes('화학') && relatedSubjects.includes('화학'));
    assert.ok(relatedNames.includes('사회와 문화'));
    assert.ok(await highlightKey.locator('[data-match=related]').isVisible());
    assert.ok(await highlightKey.locator('[data-match=reflected]').isVisible());
    await action(student, 'result-sort', 'semester').click();
    const markedTerm = resultGroups.locator('details')
      .filter({ has: student.locator('li[data-match=reflected]') })
      .filter({ has: student.locator('li[data-match=related]') }).first();
    await markedTerm.locator('summary').click();
    assert.ok(await markedTerm.locator('li[data-match=reflected] .result-reflected-badge').first().isVisible());
    assert.ok(await markedTerm.locator('li[data-match=related] .result-reflected-badge').first().isHidden());
    await markedTerm.locator('li[data-match=related]').first().scrollIntoViewIfNeeded();
    await capture(student, 'student-result-highlights');
    await student.getByRole('button', { name: '검증 결과' }).click();
    assert.ok(await confirmation.isVisible());
    await confirmation.getByRole('button', { name: '확인', exact: true }).click();
    assert.equal(await student.getByText('진로 연결', { exact: true }).count(), 0);
    const submitDialog = student.getByRole('dialog', { name: '과목 선택 결과 제출' });
    const resultScreen = await student.locator('.stage').elementHandle();
    await action(student, 'prepare-submit').click();
    assert.ok(await resultScreen.evaluate((element) => element.isConnected));
    assert.equal(await student.locator('.stage [data-action=presentation-toggle]').count(), 0);
    const presentButton = submitDialog.getByRole('button', { name: '발표를 희망해요.' });
    assert.equal(await presentButton.getAttribute('aria-pressed'), 'false');
    assert.equal(await presentButton.locator('use').first().getAttribute('href'), '#i-hand-raise');
    assert.ok(await presentButton.locator('.presentation-switch').isVisible());
    await capture(student, 'student-presentation-off');
    await presentButton.click();
    assert.equal(await presentButton.getAttribute('aria-pressed'), 'true');
    assert.ok(await presentButton.locator('.presentation-thumb .icon').isVisible());
    await presentButton.press('Space');
    assert.equal(await presentButton.getAttribute('aria-pressed'), 'false');
    await presentButton.click();
    await submitDialog.locator('[name=reflection]').fill('화학을 골랐어요.');
    await student.keyboard.press('Escape');
    await action(student, 'prepare-submit').click();
    assert.equal(await presentButton.getAttribute('aria-pressed'), 'true');
    assert.equal(await submitDialog.locator('[name=reflection]').inputValue(), '화학을 골랐어요.');
    await student.setViewportSize({ width: 320, height: 568 });
    assert.ok(await submitDialog.evaluate((element) => {
      const { left, right } = element.getBoundingClientRect();
      return left === 0 && right === innerWidth && element.scrollHeight <= element.clientHeight;
    }));
    await student.setViewportSize({ width: 360, height: 640 });
    await capture(student, 'student-submission-dialog');
    await submitDialog.getByRole('button', { name: '제출하기', exact: true }).click();
    await action(student, 'redesign').waitFor();
    assert.equal(await student.locator('.stage h1').textContent(), '과목 선택 결과를 제출했어요!');
    assert.deepEqual(await student.evaluate(() => student.participant.submission.requiredReviewed), [0, 1, 2, 3, 4, 5]);
    await assertFit(student, 'submit');
    await capture(student, 'student-submitted');
    const [image] = await Promise.all([student.waitForEvent('download'), action(student, 'export-student-image').click()]);
    assert.match(image.suggestedFilename(), /미래 탐험가.*\.png$/);
    const imagePath = path.join(screenshots, 'student-result-sheet.png');
    await image.saveAs(imagePath);
    const png = fs.readFileSync(imagePath);
    assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert.ok(png.readUInt32BE(16) >= 1440);
    assert.ok(png.readUInt32BE(20) > 2400 && png.readUInt32BE(20) <= 4096);
    const [workbook] = await Promise.all([teacher.waitForEvent('download'), action(teacher, 'export-results').click()]);
    assert.match(workbook.suggestedFilename(), /수업-결과\.xlsx$/);
    const workbookFile = fs.readFileSync(await workbook.path());
    for (const value of ['미래 탐험가', reason, '화학을 골랐어요.', '1학년 1학기', '3학년 2학기']) {
      assert.ok(workbookFile.includes(Buffer.from(value)), value);
    }
    assert.ok(await teacher.locator('.room .qr-panel').isVisible());
    await action(teacher, 'view-response').waitFor();
    assert.deepEqual(await teacher.locator('.roster-group').evaluateAll((groups) => groups.map((group) => group.ariaLabel)), ['발표 희망', '제출 완료']);
    assert.equal(await teacher.getByRole('region', { name: '발표 희망', exact: true }).locator('[data-action=view-response]').count(), 1);
    assert.equal(await teacher.getByRole('region', { name: '제출 완료', exact: true }).locator('[data-action=view-response]').count(), 0);
    await action(teacher, 'view-response').click();
    assert.ok((await teacher.locator('dialog').textContent()).includes(reason));
    await action(teacher, 'close-dialog').click();
    await action(teacher, 'draw-form').click();
    await teacher.locator('dialog [type=submit]').click();
    const drawResults = teacher.getByRole('dialog', { name: '발표자 선정 결과' });
    await drawResults.waitFor();
    assert.deepEqual(await drawResults.locator('.draw-result-rank').allTextContents(), ['1번째']);
    await drawResults.getByRole('button', { name: '발표 시작하기' }).click();
    const presentation = teacher.getByRole('dialog', { name: '선택과목 발표' });
    await presentation.waitFor();
    assert.equal(await presentation.locator('.presentation-name').count(), 1);
    const semesterPanels = presentation.locator('.presentation-semester');
    assert.deepEqual(await presentation.locator('.presentation-grade h3').allTextContents(), ['1학년', '2학년', '3학년']);
    assert.equal(await semesterPanels.count(), 6);
    assert.deepEqual(await semesterPanels.evaluateAll((panels) => panels.map((panel) => panel.open)), [false, false, true, true, false, false]);
    await student.locator('[data-presentation-rank]').waitFor({ timeout: 4000 });
    assert.match(await student.locator('[data-presentation-rank]').textContent(), /1번째/);
    await semesterPanels.nth(0).locator('summary').click();
    const electives = semesterPanels.nth(2).getByRole('list', { name: '2학년 1학기 선택과목', exact: true });
    const required = semesterPanels.nth(0).getByRole('list', { name: '1학년 1학기 필수선택과목', exact: true });
    assert.ok(await electives.isVisible());
    assert.deepEqual(await required.locator('.presentation-course-name').allTextContents(),
      ['공통국어1', '공통수학1', '공통영어1', '통합사회1', '한국사1', '과학탐구실험1', '통합과학1', '음악', '체육1', '기술·가정']);
    assert.equal(await required.locator('.presentation-course-name').first().evaluate((node) => getComputedStyle(node).color), 'rgb(103, 103, 103)');
    assert.equal(await presentation.locator('[data-required] :is(.highlight-reflected, .highlight-related, .presentation-badge)').count(), 0);
    assert.ok(await presentation.locator('.presentation-courses .highlight-reflected').count() > 0);
    assert.ok(await presentation.locator('.presentation-courses .highlight-related').count() > 0);
    const answerPanel = presentation.locator('#presentation-answer');
    assert.ok(await answerPanel.isHidden());
    await presentation.getByRole('button', { name: '희망 진로' }).click();
    assert.deepEqual(await answerPanel.locator('p').allTextContents(), ['간호사']);
    await presentation.getByRole('button', { name: '희망 학과' }).click();
    assert.deepEqual(await answerPanel.locator('p').allTextContents(), ['간호학과']);
    await presentation.getByRole('button', { name: '과목 선택 소감' }).click();
    assert.deepEqual(await answerPanel.locator('p').allTextContents(), ['화학을 골랐어요.', reason]);
    await capture(teacher, 'teacher-presentation');
    await semesterPanels.nth(2).locator('summary').press('Space');
    assert.ok(await electives.isHidden());
    assert.ok(await presentation.evaluate((element) => element.clientWidth === innerWidth && element.clientHeight === innerHeight));
    await presentation.press('Escape');
    await drawResults.waitFor();
    await drawResults.getByRole('button', { name: '뒤로가기' }).click();
    await action(teacher, 'present').click();
    await drawResults.getByRole('button', { name: '발표 시작하기' }).click();
    await presentation.waitFor();
    await presentation.getByRole('button', { name: '뒤로가기' }).click();
    await drawResults.getByRole('button', { name: '뒤로가기' }).click();

    await action(student, 'redesign').click();
    await action(student, 'stage', '1').click();
    await student.locator('[name=career]').fill('');
    await departmentPicker.click();
    await departmentSearch.fill('교육학과');
    await student.getByRole('option', { name: '교육학과', exact: true }).click();
    await action(student, 'stage', '3').click();
    await verifyButton.click();
    assert.deepEqual(await confirmation.getByRole('list', { name: '교육학과 반영과목 전체 목록' }).locator('li').allTextContents(), [
      '화법과 언어', '독서와 작문', '사회와 문화', '진로와 직업', '교육의 이해', '논술',
    ]);
    assert.deepEqual(await confirmation.locator('.verification-group h3').allTextContents(), ['잘 골랐어요!', '빠뜨렸어요!', '추가로 알아보면 좋아요!']);
    assert.deepEqual(await confirmation.locator('.verification-group-label .small').allTextContents(), ['선택한 반영과목', '미선택한 반영과목', '미개설 반영과목']);
    assert.equal(await confirmation.locator('.verification-group.unavailable p').textContent(), '교육의 이해 · 논술');
    await student.setViewportSize({ width: 320, height: 568 });
    assert.ok(await confirmation.evaluate((element) => element.scrollWidth <= element.clientWidth));
    await student.setViewportSize({ width: 390, height: 844 });
    await capture(student, 'student-verification-design');
    await student.setViewportSize({ width: 360, height: 640 });
    await confirmation.getByRole('button', { name: '확인', exact: true }).click();
    await action(student, 'stage', '1').click();
    await departmentPicker.click();
    await departmentSearch.fill('교통공학');
    await student.getByRole('option', { name: '교통공학과', exact: true }).click();
    await action(student, 'stage', '3').click();
    await verifyButton.click();
    assert.match(await confirmation.textContent(), /관련과목을 목록에 노란색/);
    assert.equal(await confirmation.locator('.verification-group').count(), 0);
    await confirmation.getByRole('button', { name: '확인', exact: true }).click();
    assert.ok((await relatedRows.count()) > 0);
    assert.equal(await reflectedRows.count(), 0);
    await action(student, 'stage', '1').click();
    await toggle(student, 'departmentExploring').click();
    await action(student, 'stage', '3').click();
    await verifyButton.click();
    assert.match(await confirmation.textContent(), /탐색 중/);
    assert.equal(await relatedRows.count() + await reflectedRows.count(), 0);
    assert.equal(await confirmation.locator('.verification-group').count(), 0);
    await confirmation.getByRole('button', { name: '확인', exact: true }).click();
    assert.doesNotMatch(await student.locator('.stage').textContent(), /내 선택을 확인했어요/);
    await action(student, 'stage', '4').click();
    assert.equal(await presentButton.getAttribute('aria-pressed'), 'true');
    await presentButton.click();
    await submitDialog.getByRole('button', { name: '다시 제출하기' }).click();
    await action(student, 'redesign').waitFor();
    assert.equal(await student.evaluate(() => student.participant.version), 2);
    await action(teacher, 'present').waitFor({ state: 'detached', timeout: 4000 });
    assert.ok(await action(teacher, 'draw-form').isDisabled());
    assert.ok(await student.locator('[data-presentation-rank]').isHidden());

    const submittedRoomId = await teacher.evaluate(() => teacher.room.id);
    await student.reload();
    await action(student, 'export-student-image').waitFor();
    await action(teacher, 'view-response').waitFor();
    await action(teacher, 'leave-teacher').click();
    await startClass.click();
    await teacher.locator('.room .qr-panel').waitFor();
    assert.equal(await teacher.evaluate(() => teacher.room.id), submittedRoomId);
    await action(teacher, 'end-form').click();
    await action(teacher, 'finish-room').click();
    await student.locator('.status-view').waitFor();
    await startClass.waitFor();
    assert.ok(await teacher.evaluate(() => !readSession(teacherSessionKey)));
    await startClass.click();
    await teacher.locator('.room .qr-panel').waitFor();
    const reloadRoomId = await teacher.evaluate(() => teacher.room.id);
    await teacher.reload();
    await teacher.locator('.room .qr-panel').waitFor();
    assert.equal(await teacher.evaluate(() => teacher.room.id), reloadRoomId);
    await action(teacher, 'end-form').click();
    await action(teacher, 'finish-room').click();
    await openSettings.click();
    await action(teacher, 'teacher-tab', 'archives').click();
    assert.ok(await teacher.getByRole('heading', { name: '저장한 결과가 없어요' }).isVisible());
    assert.deepEqual(errors, []);
    console.log('QR arrival, mobile forms, classroom realtime, reload, presentation, downloads and deletion passed.');
    console.log('Screenshots:', screenshots);
  } finally {
    await cleanupTeacher?.evaluate(async () => {
      if (readSession(teacherSessionKey)) await liveTeacherRequest('close');
    }).catch(() => {});
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
