const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const parse = (xmlText) => {
  let out;
  const context = { TextDecoder, Uint8Array, self: { postMessage: (m) => (out = m) } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "public", "musicxml-worker.js"), "utf8"), context);
  context.self.onmessage({ data: { id: 1, xmlText, previewMeasureLimit: 48 } });
  assert.equal(out.ok, true, out.error);
  return out.parsed;
};
const bar = (r, l, extra = {}) => ({ r, l, tempo: 0, dyn: "", wedge: "", words: "", pedal: 1, ...extra });
const draft = (measures, extra = {}) => ({ title: "测试", fifths: 0, beats: 4, beatType: 4, measures, ...extra });

test("记谱语言:三连音、延音、倚音、升降号都写对", async () => {
  const { pieceToXML, findFaults } = await import("../public/ai/compose.js");
  const raw = draft([
    bar("C5:e3 D5:e3 E5:e3 F#5:q Bb4:h~", "[C3, G3]:w", { tempo: 120, dyn: "p" }),
    bar("g:D#5 Bb4:q (E5:e. F5:s) r:h", "C3:q3 E3:q3 G3:q3 C3:h"),
  ]);
  assert.deepEqual(findFaults(raw), []);
  const { notes, totalDuration } = parse(pieceToXML(raw));
  const triplet = [...notes].filter((n) => n.staff === 1).slice(0, 3);
  assert.deepEqual([...triplet].map((n) => Math.round(n.start * 1000)), [0, 167, 333]);
  assert.equal(notes.find((n) => n.spell === "Bb4").dq, 3, "延音应合并成一个长音");
  assert.ok(notes.some((n) => n.spell === "F#5") && notes.some((n) => n.grace));
  assert.equal(totalDuration, 4);
});

test("写错的小节能被指出,并就地修成合法小节", async () => {
  const { pieceToXML, findFaults } = await import("../public/ai/compose.js");
  const raw = draft([bar("C5:q D5:q E5:q", "C3:w"), bar("C5:h D5:h E5:h", "H3:q C3:h."), bar("C5:e3 D5:e3", "C3:w"), bar("C5:w)", "(C3:h~ D3:h")]);
  assert.deepEqual(findFaults(raw).map((f) => f.number + f.hand), ["1右手", "2右手", "2左手", "3右手"]);
  const parsed = parse(pieceToXML(raw));
  assert.equal(parsed.measures.length, 4);
  assert.deepEqual([...parsed.measureQ], [0, 4, 8, 12]);
});

test("边写边读:没写完的 JSON 也能取出曲名和小节", async () => {
  const { readDraft } = await import("../public/ai/compose.js");
  const d = readDraft('{"title":"雨停了","subtitle":"x","measures":[{"r":"C5:w","l":"C3:w","tempo":60},{"r":"D5:w","l":"D3');
  assert.equal(d.title, "雨停了");
  assert.deepEqual(d.measures, [{ r: "C5:w", l: "C3:w" }]);
});

test("AI 赏析:谱面摘要不漏音,段落校正后可用", async () => {
  const { scoreDigest, normalizeGuide } = await import("../public/ai/guide.js");
  const xml = fs.readFileSync(path.join(__dirname, "..", "public", "originals", "carousel.musicxml"), "utf8");
  const parsed = parse(xml);
  const digest = scoreDigest(parsed, { title: "旋转木马", authors: "Claude" });
  assert.match(digest, /^1 @0:00 \[C 大调或 A 小调调号;3\/4;“像上了发条”;p\] R 1:A5\/\.5/m);
  assert.match(digest, /D#5/, "升 D 不能写成降 E");
  assert.equal(digest.split("\n").filter((l) => /^\d+ @/.test(l)).length, 83);
  const s = (measure) => ({ measure, title: "题", text: "文" });
  const guide = normalizeGuide({ genre: "圆舞曲", intro: "介绍", tips: [{ head: "听低音：", body: "往下走" }], sections: [s(40), s(3), s(4), s(999)] }, parsed, { name: "旋转木马" });
  assert.deepEqual(guide.sections.map((x) => x.measure), [1, 40], "首段从头开始,越界和贴太近的去掉");
  assert.deepEqual(guide.tips, ["听低音:往下走"]);
});
