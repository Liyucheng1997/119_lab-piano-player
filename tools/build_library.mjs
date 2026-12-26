// 生成 public/library/manifest.json:钢琴名曲的编目(中文名、作曲家、感觉、时期、体裁、一句听感、时长、快慢)。
// 编目写在 tools/catalog/*.txt;时长和快慢从音符算出来。
// 用法:node tools/build_library.mjs [openpiano 目录] [3d-synthesia 目录]
//   给了目录时,先从里面复制 piano-midi.de 的 MIDI(CC BY-SA 3.0 DE)和两首 AI 仿作(MIT)。

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url)), pub = path.join(here, "../public"), out = path.join(pub, "library");
const [engine, synthesia] = process.argv.slice(2);
const read = (f) => fs.readFileSync(path.join(here, "catalog", f), "utf8");
const lines = (f) => read(f).split(/\r?\n/).filter((l) => l && !l.startsWith("#")).map((l) => l.split("|"));
const feels = JSON.parse(read("feels.json"));

// ---------- 作曲家与时期 ----------
const PERIODS = [
  ["巴洛克", "对位、织体清晰，像精密的钟表", ["巴赫", "佩措尔德", "亨德尔", "帕赫贝尔"]],
  ["古典主义", "匀称、明朗，海顿和莫扎特的时代", ["海顿", "莫扎特", "克莱门蒂", "贝多芬"]],
  ["浪漫主义", "把心事都写进琴里", ["舒伯特", "门德尔松", "舒曼", "肖邦", "李斯特", "勃拉姆斯", "布格缪勒", "辛定", "莫什科夫斯基", "戈多夫斯基"]],
  ["民族乐派", "俄罗斯、西班牙、北欧的风土", ["柴可夫斯基", "穆索尔斯基", "鲍罗丁", "巴拉基列夫", "里姆斯基-科萨科夫", "拉赫玛尼诺夫", "格里格", "阿尔贝尼斯", "格拉纳多斯"]],
  ["印象派", "光影、水和空气", ["德彪西", "拉威尔", "萨蒂"]],
  ["拉格泰姆与轻音乐", "耳熟能详，听着不累", ["乔普林", "塞内维尔", "理查德·克莱德曼曲目", "罗宁（改编自巴赫）"]],
  ["民歌与节日", "大家都会唱的调子", ["意大利民歌", "英国民歌", "法国民歌", "列昂托维奇", "希尔姐妹", "皮尔庞特"]],
  ["AI 仿作", "Claude 接着名作往下写，原作者没有写过", ["Claude（仿贝多芬）", "Claude（仿肖邦）"]],
];
const periodOf = new Map(PERIODS.flatMap(([name, , who]) => who.map((w) => [w, name])));
const COMPOSER = {
  "Isaac Albéniz": "阿尔贝尼斯", "Johann Sebastian Bach": "巴赫", "Mily Balakirev": "巴拉基列夫", "Ludwig van Beethoven": "贝多芬", "Alexander Borodin": "鲍罗丁",
  "Johannes Brahms": "勃拉姆斯", "Friedrich Burgmüller": "布格缪勒", "Frédéric Chopin": "肖邦", "Muzio Clementi": "克莱门蒂", "Claude Debussy": "德彪西",
  "Leopold Godowsky": "戈多夫斯基", "Enrique Granados": "格拉纳多斯", "Edvard Grieg": "格里格", "Joseph Haydn": "海顿", "Franz Liszt": "李斯特",
  "Felix Mendelssohn": "门德尔松", "Moritz Moszkowski": "莫什科夫斯基", "Wolfgang Amadeus Mozart": "莫扎特", "Modest Mussorgsky": "穆索尔斯基",
  "Sergei Rachmaninoff": "拉赫玛尼诺夫", "Maurice Ravel": "拉威尔", "Franz Schubert": "舒伯特", "Robert Schumann": "舒曼", "Christian Sinding": "辛定", "Pyotr Ilyich Tchaikovsky": "柴可夫斯基",
};

// ---------- 素材 ----------
fs.mkdirSync(out, { recursive: true });
const picks = lines("classics.txt");
const names = path.join(here, "catalog/classics-source.json"); // 编号 -> 作曲家、原名
if (engine) {
  const all = JSON.parse(fs.readFileSync(path.join(engine, "packages/score/src/catalogue/classics.json"), "utf8"));
  const keep = {};
  fs.mkdirSync(path.join(pub, "classics"), { recursive: true });
  for (const [id] of picks) {
    const p = all.find((x) => x.path === `classics/${id}.mid`);
    if (p.license !== "CC BY-SA 3.0 DE") throw new Error(id + " 的授权变了:" + p.license);
    keep[id] = [p.composer, p.title];
    fs.copyFileSync(path.join(engine, "public/music", p.path), path.join(pub, "classics", id + ".mid"));
  }
  fs.writeFileSync(names, JSON.stringify(keep, null, 0).replace(/\],/g, "],\n"));
  fs.copyFileSync(path.join(engine, "public/licenses/piano-midi.txt"), path.join(pub, "classics/LICENSE.txt"));
}
if (synthesia) {
  fs.mkdirSync(path.join(pub, "imagined"), { recursive: true });
  for (const f of ["moonlight-4", "etude-25-13"]) fs.copyFileSync(path.join(synthesia, "public/imagined", f + ".musicxml"), path.join(pub, "imagined", f + ".musicxml"));
  fs.writeFileSync(path.join(pub, "imagined/LICENSE.txt"), "New music by Claude (AI), from https://github.com/AabhasK/3d-synthesia (public/imagined).\n\n" + fs.readFileSync(path.join(synthesia, "LICENSE"), "utf8"));
}
const source = JSON.parse(fs.readFileSync(names, "utf8"));

// ---------- 用页面自己的解析器量时长和快慢 ----------
const unzip = (buf) => {
  const files = {};
  let e = buf.length - 22;
  while (buf.readUInt32LE(e) !== 0x06054b50) e--;
  let p = buf.readUInt32LE(e + 16);
  for (let n = buf.readUInt16LE(e + 10); n--; ) {
    const size = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), o = buf.readUInt32LE(p + 42);
    const s = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28), d = buf.subarray(s, s + size);
    files[buf.toString("utf8", p + 46, p + 46 + nl)] = buf.readUInt16LE(p + 10) ? zlib.inflateRawSync(d) : d;
    p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return files;
};
const box = { TextDecoder, Uint8Array, console, fflate: { unzipSync: (u) => unzip(Buffer.from(u)) } };
box.self = { postMessage: (m) => (box.answer = m) };
vm.createContext(box);
vm.runInContext(fs.readFileSync(path.join(pub, "musicxml-worker.js"), "utf8"), box);
function parse(url) {
  const data = fs.readFileSync(path.join(pub, decodeURIComponent(url)));
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.length);
  box.self.onmessage({ data: { id: 1, previewMeasureLimit: 1e9, ...(/\.mid$/.test(url) ? { midiBuffer: buffer } : /\.mxl$/.test(url) ? { mxlBuffer: buffer } : { xmlText: data.toString("utf8") }) } });
  if (!box.answer.ok) throw new Error(url + ":" + box.answer.error);
  return box.answer.parsed;
}
const PACES = [
  { name: "很慢", hint: "一个音一个音地落下来" }, { name: "从容", hint: "散步的速度" }, { name: "活跃", hint: "坐不住，想跟着动" }, { name: "飞快", hint: "音符像雨一样密" },
];
/** 听感上的快慢:大部分时间里,每秒弹下多少个不同的时刻(同时按下的和弦算一次) */
function paceOf({ notes }) {
  const hits = [];
  notes.forEach((n) => (!hits.length || n.start - hits[hits.length - 1] > 0.03) && hits.push(n.start));
  const rates = [];
  for (let i = 0, j = 0; i < hits.length; i++) {
    while (hits[i] - hits[j] > 3) j++;
    rates.push((i - j + 1) / 3);
  }
  rates.sort((a, b) => a - b);
  const typical = rates[Math.floor(rates.length * 0.6)];
  return typical < 3 ? 0 : typical < 5.2 ? 1 : typical < 8.2 ? 2 : 3;
}

const works = [];
function add({ title, by, feel, form, line, url, en, sheet }) {
  const parsed = parse(url);
  const period = periodOf.get(by);
  if (!period) throw new Error("没有给这位作曲家分时期:" + by);
  [...feel].forEach((f) => {
    if (!feels.some((x) => x.id === f)) throw new Error(title + " 的感觉写错了:" + f);
  });
  works.push({ title, by, line, url, feel: [...feel], period, form, pace: PACES[paceOf(parsed)].name, seconds: Math.round(parsed.totalDuration), en, ...(sheet ? {} : { sheet: false }) });
}
const old = new Map(JSON.parse(fs.readFileSync(path.join(pub, "musetrainer/manifest.json"), "utf8")).works.map((w) => [w.id, w]));
for (const [id, title, by, feel, form, line] of lines("scores.txt")) {
  const w = old.get(id);
  if (!w && !id.startsWith("@")) throw new Error("musetrainer 里没有:" + id);
  old.delete(id);
  add({ title, by, feel, form, line, url: w ? w.url : id.slice(1), en: w ? w.title : "", sheet: true });
}
if (old.size) throw new Error("还没编目:" + [...old.keys()]);
for (const [id, title, feel, form, line] of picks) add({ title, by: COMPOSER[source[id][0]], feel, form, line, url: `classics/${id}.mid`, en: source[id].join(" ") });

// 同一首的其他版本排到后面,不占每组开头的位置
const variant = (w) => /版）|带指法）|另一版/.test(w.title);
works.sort((a, b) => variant(a) - variant(b));
const periods = PERIODS.map(([name, hint]) => ({ name, hint }));
fs.writeFileSync(path.join(out, "manifest.json"), `{"feels":${JSON.stringify(feels)},\n"periods":${JSON.stringify(periods)},\n"paces":${JSON.stringify(PACES)},\n"works":[\n${works.map((w) => JSON.stringify(w)).join(",\n")}\n]}\n`);
const count = (k) => Object.entries(works.reduce((t, w) => ([w[k]].flat().forEach((v) => (t[v] = (t[v] || 0) + 1)), t), {})).sort((a, b) => b[1] - a[1]).map((x) => x.join(" ")).join("  ");
console.log(works.length, "首\n感觉", count("feel"), "\n时期", count("period"), "\n体裁", count("form"), "\n快慢", count("pace"));
const odd = works.filter((w) => (w.feel[0] === "静" && w.pace === "飞快") || (/燃|炫/.test(w.feel[0]) && w.pace === "很慢") || (w.feel[0] === "沉" && w.pace === "飞快"));
if (odd.length) console.log("感觉与快慢不大对得上,值得再听一遍:", odd.map((w) => `${w.title}(${w.feel.join("")},${w.pace})`).join("、"));
