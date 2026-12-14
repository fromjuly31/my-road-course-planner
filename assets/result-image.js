'use strict';

const myRoadResultImage = (() => {
  const colors = {
    paper: '#f3f1e8',
    card: '#fffdf7',
    ink: '#19332d',
    muted: '#526b62',
    green: '#1f5b48',
    mint: '#dceee2',
    border: '#dbe3d8',
    white: '#fffdf7',
  };
  const font = (size, weight = 500) => `${weight} ${size}px "Noto Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif`;

  function render(result) {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    const width = 1080;
    const margin = 42;
    const gap = 18;
    const contentWidth = width - margin * 2;
    const cardWidth = (contentWidth - gap) / 2;
    const cardPadding = 26;

    function wrap(value, maxWidth, size, weight) {
      context.font = font(size, weight);
      return String(value).split(/\r?\n/).flatMap((paragraph) => {
        const lines = [];
        let line = '';
        for (const word of paragraph.trim().split(/\s+/)) {
          const next = line ? `${line} ${word}` : word;
          if (context.measureText(next).width <= maxWidth) {
            line = next;
            continue;
          }
          if (line) lines.push(line);
          line = '';
          for (const character of word) {
            if (context.measureText(line + character).width > maxWidth && line) {
              lines.push(line);
              line = '';
            }
            line += character;
          }
        }
        return [...lines, line];
      });
    }

    const title = wrap(result.title, contentWidth - 88, 23, 550);
    const career = wrap(result.career, contentWidth - 64, 25, 650);
    const footer = wrap(result.curriculum, contentWidth, 19, 550);
    const termCards = result.semesters.map(({ label, selected, required }) => {
      const list = (names) => names.map((name) => wrap(name, cardWidth - cardPadding * 2 - 19, 23, 550));
      const choices = list(selected);
      const fixed = list(required);
      const lineCount = [...choices, ...fixed].reduce((sum, lines) => sum + lines.length, 0);
      return { label, choices, fixed, height: 157 + lineCount * 33 + (fixed.length ? 53 : 0) };
    });
    const notes = result.notes.map(({ label, value }) => ({ label, lines: wrap(value, contentWidth - 64, 23, 500) }));
    const headerHeight = 192 + title.length * 32;
    const profileHeight = 108 + career.length * 34;
    const gridHeight = termCards.filter((_, index) => index % 2 === 0)
      .reduce((sum, card, index) => sum + Math.max(card.height, termCards[index * 2 + 1].height) + gap, -gap);
    const notesHeight = notes.reduce((sum, note) => sum + 66 + note.lines.length * 33 + gap, 0);
    const footerHeight = 52 + footer.length * 26;
    const height = margin + headerHeight + 20 + profileHeight + 88 + gridHeight + (notes.length ? 24 + notesHeight : 0) + footerHeight;
    const scale = Math.min(2, 4096 / Math.max(width, height));
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    context.scale(scale, scale);
    context.textBaseline = 'top';

    function box(x, y, w, h, radius, fill, stroke) {
      context.beginPath();
      context.roundRect(x, y, w, h, radius);
      context.fillStyle = fill;
      context.fill();
      if (stroke) {
        context.lineWidth = 1.5;
        context.strokeStyle = stroke;
        context.stroke();
      }
    }

    function text(value, x, y, size, color, weight = 500) {
      context.font = font(size, weight);
      context.fillStyle = color;
      context.fillText(value, x, y);
    }

    function textLines(lines, x, y, size, lineHeight, color, weight) {
      for (const line of lines) {
        text(line, x, y, size, color, weight);
        y += lineHeight;
      }
      return y;
    }

    function list(items, x, y, color) {
      for (const lines of items) {
        context.fillStyle = color;
        context.beginPath();
        context.arc(x + 5, y + 13, 3, 0, 2 * Math.PI);
        context.fill();
        y = textLines(lines, x + 18, y, 23, 33, color, 550);
      }
      return y;
    }

    context.fillStyle = colors.paper;
    context.fillRect(0, 0, width, height);
    let y = margin;
    box(margin, y, contentWidth, headerHeight, 26, colors.green);
    text('MY ROAD', margin + 36, y + 32, 20, '#c7e8d6', 750);
    text('나의 과목 선택 결과', margin + 36, y + 69, 54, colors.white, 750);
    textLines(title, margin + 39, y + 152, 23, 32, '#d9eee2', 550);
    y += headerHeight + 20;

    box(margin, y, contentWidth, profileHeight, 20, colors.card, colors.border);
    text('학생', margin + 32, y + 23, 17, colors.muted, 700);
    text(result.nickname, margin + 32, y + 51, 31, colors.ink, 750);
    textLines(career, margin + 32, y + 96, 25, 34, colors.ink, 650);
    y += profileHeight + 32;
    text('학기별 선택과목', margin + 2, y, 32, colors.ink, 750);
    context.textAlign = 'right';
    text(`선택 ${result.selectedCount}과목`, width - margin, y + 6, 22, colors.green, 700);
    context.textAlign = 'left';
    y += 56;

    for (let index = 0; index < termCards.length; index += 2) {
      const pair = termCards.slice(index, index + 2);
      const rowHeight = Math.max(...pair.map((card) => card.height));
      pair.forEach((card, column) => {
        const x = margin + column * (cardWidth + gap);
        const inset = x + cardPadding;
        box(x, y, cardWidth, rowHeight, 19, colors.card, colors.border);
        box(inset, y + 19, cardWidth - cardPadding * 2, 45, 10, colors.mint);
        text(card.label, inset + 13, y + 28, 24, colors.ink, 750);
        text(card.choices.length ? '선택과목' : '선택과목 없음', inset, y + 86, 18, card.choices.length ? colors.green : colors.muted, 750);
        const choiceEnd = list(card.choices, inset, y + 118, colors.ink);
        if (card.fixed.length) {
          text('필수과목', inset, choiceEnd + 18, 18, colors.muted, 700);
          list(card.fixed, inset, choiceEnd + 50, colors.muted);
        }
      });
      y += rowHeight + gap;
    }
    y += 6;
    for (const note of notes) {
      const noteHeight = 66 + note.lines.length * 33;
      box(margin, y, contentWidth, noteHeight, 18, colors.card, colors.border);
      text(note.label, margin + 32, y + 20, 20, colors.green, 750);
      textLines(note.lines, margin + 32, y + 52, 23, 33, colors.ink);
      y += noteHeight + gap;
    }
    textLines(footer, margin, height - footerHeight + 39, 19, 26, colors.muted, 550);

    return new Promise((resolve, reject) => {
      canvas.toBlob((file) => file ? resolve(file) : reject(new Error('결과지를 이미지로 만들지 못했어요.')), 'image/png');
    });
  }

  return { render };
})();
