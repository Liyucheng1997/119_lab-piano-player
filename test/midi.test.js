const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const root = path.join(__dirname, "../public");
function parse(bytes) {
  const context = { TextDecoder, Uint8Array, self: { postMessage: (m) => (context.answer = m) } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, "musicxml-worker.js"), "utf8"), context);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
  context.self.onmessage({ data: { id: 1, midiBuffer: buffer } });
  return context.answer;
}
const chunk = (tag, body) => [...Buffer.from(tag), 0, 0, body.length >> 8, body.length & 255, ...body];
const END = [0, 0xff, 0x2f, 0];

test("MIDI:速度变化、左右手分轨、踏板和小节都对得上", () => {
  const bytes = Buffer.from([
    ...chunk("MThd", [0, 1, 0, 3, 0, 96]),
    // 3/4 拍;♩=120,第 4 拍起 ♩=60
    ...chunk("MTrk", [0, 0xff, 0x58, 4, 3, 2, 24, 8, 0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0x82, 0x20, 0xff, 0x51, 3, 0x0f, 0x42, 0x40, ...END]),
    ...chunk("MTrk", [0, 0xb0, 64, 127, 0, 0x90, 72, 100, 96, 72, 0, 0x81, 0x40, 74, 50, 0, 0xb0, 64, 0, 96, 0x80, 74, 0, ...END]),
    ...chunk("MTrk", [0, 0x90, 48, 64, 96, 0x80, 48, 0, ...END]),
  ]);
  const { ok, parsed, error } = parse(bytes);
  assert.ok(ok, error);
  const [low, high] = [...parsed.notes].sort((a, b) => a.midi - b.midi);
  assert.deepEqual([low.staff, high.staff, high.start, high.duration], [2, 1, 0, 0.5]);
  const last = parsed.notes.at(-1);
  assert.deepEqual([last.midi, last.start, last.duration, last.q], [74, 1.5, 1, 3]);
  assert.ok(Math.abs(last.vel - 50 / 127) < 1e-9);
  assert.deepEqual([...parsed.measures], [0, 1.5]);
  assert.deepEqual({ ...parsed.pedals[0] }, { start: 0, end: 1.5 });
});

test("坏掉的 MIDI 给出能看懂的提示", () => {
  assert.equal(parse(Buffer.from("hello world, not midi")).error, "这不是 MIDI 文件");
});

test("曲库:每首都有文件、感觉、听感和分类", () => {
  const { feels, periods, paces, works } = JSON.parse(fs.readFileSync(path.join(root, "library/manifest.json"), "utf8"));
  const known = new Set(feels.map((f) => f.id));
  assert.equal(new Set(works.map((w) => w.url)).size, works.length, "不能有重复");
  for (const w of works) {
    assert.ok(fs.existsSync(path.join(root, decodeURIComponent(w.url))), w.url);
    assert.ok(w.title && w.by && w.line && w.form && w.seconds > 0, w.title);
    assert.ok(w.feel.length && w.feel.every((f) => known.has(f)), w.title);
    assert.ok(periods.some((p) => p.name === w.period) && paces.some((p) => p.name === w.pace), w.title);
  }
  assert.ok(fs.readFileSync(path.join(root, "classics/LICENSE.txt"), "utf8").includes("Bernd Krueger"));
});
