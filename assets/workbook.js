'use strict';

const myRoadWorkbook = (() => {
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const sheetsType = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const packageRelations = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const officeRelations = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const submissionPath = 'xl/worksheets/sheet3.xml';
  const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    return value;
  });

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function zip(files) {
    const content = [];
    const directory = [];
    let offset = 0;
    let directorySize = 0;
    for (const [path, text] of files) {
      const name = encoder.encode(path);
      const bytes = encoder.encode(xmlHeader + text);
      const crc = crc32(bytes);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(12, 33, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, bytes.length, true);
      local.setUint32(22, bytes.length, true);
      local.setUint16(26, name.length, true);
      content.push(local.buffer, name, bytes);

      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(14, 33, true);
      entry.setUint32(16, crc, true);
      entry.setUint32(20, bytes.length, true);
      entry.setUint32(24, bytes.length, true);
      entry.setUint16(28, name.length, true);
      entry.setUint32(42, offset, true);
      directory.push(entry.buffer, name);
      directorySize += entry.byteLength + name.length;
      offset += local.byteLength + name.length + bytes.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    return new Blob([...content, ...directory, end.buffer], { type: mime });
  }

  const xml = (value) => String(value ?? '').slice(0, 32767)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]);

  function worksheet(rows, widths) {
    const cols = widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('');
    const data = rows.map((row, index) => {
      const cells = row.map((value) => typeof value === 'number' && Number.isFinite(value)
        ? `<c><v>${value}</v></c>`
        : `<c t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`).join('');
      return `<row r="${index + 1}">${cells}</row>`;
    }).join('');
    return `<worksheet xmlns="${sheetsType}">${cols ? '<cols>' + cols + '</cols>' : ''}<sheetData>${data}</sheetData></worksheet>`;
  }

  function create(summary, courses, submission) {
    const sheets = [
      { name: '제출 결과', data: worksheet(summary, [25, 18, 21, 17, 21, 12, 12, 35, 35, 35, 35, 35, 35, 42, 42, 36]) },
      { name: '과목별 목록', data: worksheet(courses, [25, 18, 18, 30, 22, 11, 10]) },
    ];
    if (submission) sheets.push({ name: '제출 정보', data: worksheet([[JSON.stringify(submission)]], []), hidden: true });
    const manifest = sheets.map(({ name, hidden }, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"${hidden ? ' state="hidden"' : ''}/>`).join('');
    const overrides = sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
    const relationships = sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${officeRelations}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('');
    return zip([
      ['[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${overrides}</Types>`],
      ['_rels/.rels', `<Relationships xmlns="${packageRelations}"><Relationship Id="rId1" Type="${officeRelations}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `<workbook xmlns="${sheetsType}" xmlns:r="${officeRelations}"><sheets>${manifest}</sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="${packageRelations}">${relationships}</Relationships>`],
      ...sheets.map(({ data }, i) => [`xl/worksheets/sheet${i + 1}.xml`, data]),
    ]);
  }

  async function readSubmission(file) {
    const failure = () => new Error('앱에서 내려받은 학생 결과 Excel 원본을 선택해 주세요.');
    if (file.size > 2_000_000) throw failure();
    const buffer = await file.arrayBuffer();
    const view = new DataView(buffer);
    for (let start = 0; start + 30 <= buffer.byteLength;) {
      if (view.getUint32(start, true) !== 0x04034b50) break;
      const flags = view.getUint16(start + 6, true);
      const method = view.getUint16(start + 8, true);
      const size = view.getUint32(start + 18, true);
      const nameLength = view.getUint16(start + 26, true);
      const dataStart = start + 30 + nameLength + view.getUint16(start + 28, true);
      if (flags & 8 || dataStart + size > buffer.byteLength) break;
      const name = decoder.decode(new Uint8Array(buffer, start + 30, nameLength));
      if (name === submissionPath && method === 0) {
        const bytes = new Uint8Array(buffer, dataStart, size);
        if (crc32(bytes) !== view.getUint32(start + 14, true)) throw failure();
        const document = new DOMParser().parseFromString(decoder.decode(bytes), 'application/xml');
        const payload = document.getElementsByTagNameNS(sheetsType, 't')[0]?.textContent;
        try { return JSON.parse(payload); } catch { throw failure(); }
      }
      start = dataStart + size;
    }
    throw failure();
  }

  return { create, readSubmission };
})();
