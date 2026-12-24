const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const workerPath = path.join(__dirname, "..", "public", "musicxml-worker.js");
const workerSource = fs.readFileSync(workerPath, "utf8");

function runWorker(data) {
  const messages = [];
  const context = {
    TextDecoder,
    Uint8Array,
    self: { postMessage: (message) => messages.push(message) },
  };
  vm.runInNewContext(workerSource, context, { filename: workerPath });
  assert.equal(context.DOMParser, undefined, "测试环境必须不提供 DOMParser");
  context.self.onmessage({ data });
  assert.equal(messages.length, 1);
  return messages[0];
}

test("纯 MusicXML 在没有 DOMParser 的 Worker 环境中可解析", () => {
  const xmlText = fs.readFileSync(path.join(__dirname, "..", "public", "samples", "twinkle.musicxml"), "utf8");
  const result = runWorker({ id: 1, xmlText, previewMeasureLimit: 48 });

  assert.equal(result.ok, true);
  assert.ok(result.parsed.notes.length > 0);
  assert.ok(result.parsed.totalDuration > 0);
});

test("大谱预览只保留指定数量的小节", () => {
  const measures = Array.from({ length: 50 }, (_, index) => `
    <measure number="${index + 1}">
      <attributes><divisions>1</divisions></attributes>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note>
    </measure>`).join("");
  const xmlText = `<score-partwise version="3.1"><part id="P1">${measures}</part></score-partwise>`;
  const result = runWorker({ id: 2, xmlText, previewMeasureLimit: 48 });

  assert.equal(result.ok, true);
  assert.equal(result.isPreview, true);
  assert.equal(result.measureCount, 50);
  assert.equal((result.xmlText.match(/<measure\b/g) || []).length, 48);
  assert.equal(result.parsed.notes.length, 50, "播放数据应保留完整乐谱");
});

const wrap = (body) => `<score-partwise version="3.1"><part id="P1">${body}</part></score-partwise>`;
const quarter = (step, extra = "") => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>1</duration>${extra}</note>`;

test("中途变速时,后面的音符按累加时间排布", () => {
  const xmlText = wrap(`
    <measure number="1"><attributes><divisions>1</divisions></attributes><sound tempo="60"/>
      ${quarter("C")}${quarter("D")}${quarter("E")}${quarter("F")}</measure>
    <measure number="2"><sound tempo="120"/>${quarter("G")}${quarter("A")}</measure>`);
  const { parsed } = runWorker({ id: 3, xmlText, previewMeasureLimit: 48 });
  assert.deepEqual([...parsed.notes].map((n) => n.start), [0, 1, 2, 3, 4, 4.5]);
  assert.equal(parsed.tempo, 60, "显示的速度应为开头的速度");
  assert.equal(parsed.totalDuration, 5);
});

test("解析谱表、指法与踏板,倚音排在主音之前", () => {
  const xmlText = wrap(`
    <measure number="1"><attributes><divisions>1</divisions></attributes><sound tempo="60"/>
      <direction><direction-type><pedal type="start"/></direction-type></direction>
      ${quarter("C", "<staff>1</staff><notations><technical><fingering>3</fingering></technical></notations>")}
      <note><grace/><pitch><step>D</step><octave>4</octave></pitch><staff>1</staff></note>
      ${quarter("E", "<staff>2</staff>")}
      <direction><direction-type><pedal type="stop"/></direction-type></direction></measure>`);
  const { parsed } = runWorker({ id: 4, xmlText, previewMeasureLimit: 48 });
  const [c, d, e] = parsed.notes;
  assert.equal(c.fingerHint, 3);
  assert.equal(d.grace, true);
  assert.ok(d.start > c.start && d.start < e.start);
  assert.equal(e.staff, 2);
  assert.equal(parsed.pedals.length, 1);
  assert.equal(parsed.pedals[0].start, 0);
  assert.equal(parsed.pedals[0].end, 2);
});

test("强弱记号换算成力度,渐强在两个记号之间过渡", () => {
  const dyn = (m) => `<direction><direction-type><dynamics><${m}/></dynamics></direction-type></direction>`;
  const wedge = (t) => `<direction><direction-type><wedge type="${t}"/></direction-type></direction>`;
  const xmlText = wrap(`<measure number="1"><attributes><divisions>1</divisions></attributes>
    ${dyn("p")}${quarter("C")}${wedge("crescendo")}${quarter("D")}${quarter("E")}${wedge("stop")}${dyn("f")}${quarter("F")}</measure>`);
  const { parsed } = runWorker({ id: 5, xmlText, previewMeasureLimit: 48 });
  const [c, d, e, f] = [...parsed.notes].map((n) => n.dyn);
  assert.ok(c === d && d < e && e < f, [c, d, e, f].join());
});

test("没有强弱记号的谱子不带力度字段", () => {
  const { parsed } = runWorker({ id: 6, xmlText: wrap(`<measure number="1"><attributes><divisions>1</divisions></attributes>${quarter("C")}</measure>`), previewMeasureLimit: 48 });
  assert.equal("dyn" in parsed.notes[0], false);
});

test("原创曲目:赏析段落都落在曲子里,且每个音都弹得到", async () => {
  const { planPerformance } = await import("../public/hall/fingering.js");
  const root = path.join(__dirname, "..", "public");
  const { works } = JSON.parse(fs.readFileSync(path.join(root, "originals", "manifest.json"), "utf8"));
  assert.ok(works.length >= 3);
  for (const work of works) {
    const { parsed } = runWorker({ id: 7, xmlText: fs.readFileSync(path.join(root, work.url), "utf8"), previewMeasureLimit: 48 });
    const { guide } = work;
    assert.ok(guide.intro && guide.tips.length >= 3 && guide.tips.every((t) => t.includes(":")), guide.name);
    assert.equal(guide.sections[0].measure, 1);
    const starts = guide.sections.map((s) => parsed.measures[s.measure - 1]);
    starts.forEach((t, i) => assert.ok(t !== undefined && (i === 0 || t - starts[i - 1] > 4), `${guide.name} 第 ${i + 1} 段`));
    assert.equal(planPerformance(parsed.notes).unplayed.length, 0, guide.name);
  }
});
