// 墨点谱:把音符画成纸上的一片墨点(横向是时间,纵向是音高),作曲时的预览和「我的曲子」的封面都用它。

import { parseLine } from "./score-writer.js";

/** 小节写法 → 墨点 [{ x: 小节位置, y: midi, d: 时值(四分音符), left }] */
export function dotsOf(measures) {
  const dots = [];
  measures.forEach((m, i) => {
    [m.r, m.l].forEach((line, hand) => {
      const words = String(line).trim().split(/\s+/);
      let notes = [];
      try {
        notes = parseLine(line);
      } catch {
        notes = words.flatMap((w) => { try { return parseLine(w); } catch { return []; } });
      }
      const total = notes.reduce((s, n) => s + n.len, 0) || 1;
      let at = 0;
      notes.forEach((n) => {
        n.pitches.forEach((p) => dots.push({ x: i + at / total, y: p.midi, d: n.len / 24, left: hand === 1 }));
        at += n.len;
      });
    });
  });
  return dots;
}

/** rows 行、每行 perRow 小节;ink 为墨色 */
export function drawDots(canvas, dots, { perRow = 8, rows = 3, ink = "43,33,24", total = null } = {}) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const c = canvas.getContext("2d");
  c.scale(dpr, dpr);
  const last = total ?? (dots.length ? Math.floor(dots[dots.length - 1].x) + 1 : 0);
  const from = Math.max(0, Math.ceil(last / perRow) - rows) * perRow; // 写满后往下翻
  const rowH = h / rows;
  let lo = 40, hi = 84;
  dots.forEach((d) => ((lo = Math.min(lo, d.y)), (hi = Math.max(hi, d.y))));
  for (let r = 0; r < rows; r++) {
    c.strokeStyle = `rgba(${ink},0.16)`;
    c.lineWidth = 0.6;
    for (let l = 0; l < 5; l++) {
      const y = r * rowH + rowH * (0.3 + l * 0.1);
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
    }
  }
  dots.forEach((d) => {
    const bar = d.x - from;
    if (bar < 0 || bar >= rows * perRow) return;
    const r = Math.floor(bar / perRow);
    const x = ((bar - r * perRow) / perRow) * w;
    const y = r * rowH + rowH * (0.93 - 0.86 * ((d.y - lo) / (hi - lo)));
    const size = Math.min(rowH * 0.075, 1 + Math.sqrt(d.d) * 1.15);
    c.fillStyle = `rgba(${ink},${d.left ? 0.42 : 0.88})`;
    c.beginPath();
    c.ellipse(x + 3, y, size * 1.25, size * 0.95, -0.35, 0, Math.PI * 2);
    c.fill();
  });
}
