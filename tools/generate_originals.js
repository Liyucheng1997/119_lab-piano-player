// 生成原创曲目:tools/originals/*.js → public/originals/*.musicxml + manifest.json(含简介与逐段赏析)
// 用法:node tools/generate_originals.js

const fs = require("node:fs");
const path = require("node:path");
const { toMusicXML } = require("../public/score-writer.js");

const OUT = path.join(__dirname, "..", "public", "originals");
const { parseLine } = require("../public/score-writer.js");
// 封面上的墨点:前 24 小节的 [小节位置, 音高, 时值, 是否左手]
const dotsOf = (measures) => measures.slice(0, 24).flatMap((m, i) => [m.r, m.l].flatMap((line, hand) => {
  const notes = parseLine(line);
  const total = notes.reduce((s, n) => s + n.len, 0);
  let at = 0;
  return notes.flatMap((n) => {
    const x = Math.round((i + at / total) * 1000) / 1000;
    at += n.len;
    return n.pitches.map((p) => [x, p.midi, Math.round((n.len / 24) * 100) / 100, hand]);
  });
}));
const works = ["lanterns", "last-call", "carousel"].map((id) => require("./originals/" + id));

fs.mkdirSync(OUT, { recursive: true });
const manifest = works.map(({ id, piece, meta }) => {
  meta.sections.forEach((s, i) => {
    if (s.measure < 1 || s.measure > piece.measures.length || (i && s.measure <= meta.sections[i - 1].measure)) throw new Error(`${id} 赏析段落的小节号有误:${s.measure}`);
  });
  fs.writeFileSync(path.join(OUT, id + ".musicxml"), toMusicXML(piece), "utf8");
  console.log(`《${piece.title}》 ${piece.measures.length} 小节 · ${meta.sections.length} 段赏析`);
  const { title, subtitle, genre, metric, tonality, ...guide } = meta;
  return { title: `${title} ${subtitle}`, authors: "原创 · Claude 作曲", url: `originals/${id}.musicxml`, type: "musicxml", metric, tonality, genres: genre, dots: dotsOf(piece.measures), guide: { name: title, subtitle, genre, ...guide } };
});
fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify({ works: manifest }) + "\n", "utf8");
