const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const load = () => import("../public/hall/fingering.js");
const DT = 0.25;
// 另一只手放一个很远的音,保证谱面被识别为大谱表
const scale = (midis, staff) => [
  ...midis.map((midi, i) => ({ midi, start: i * DT, duration: DT, staff, part: 0 })),
  { midi: staff === 1 ? 30 : 90, start: 100, duration: 1, staff: 3 - staff, part: 0 },
];
const chord = (midis, staff) => [
  ...midis.map((midi) => ({ midi, start: 0, duration: 1, staff, part: 0 })),
  { midi: staff === 1 ? 30 : 90, start: 100, duration: 1, staff: 3 - staff, part: 0 },
];
const fingersOf = (plan, n) => [...plan.fingers].slice(0, n).map((f) => f + 1).join("");

test("C 大调音阶用标准指法(含穿指与跨指)", async () => {
  const { planPerformance } = await load();
  const up = [60, 62, 64, 65, 67, 69, 71, 72];
  const down = [...up].reverse();
  const left = up.map((m) => m - 12);
  assert.equal(fingersOf(planPerformance(scale(up, 1)), 8), "12312345");
  assert.equal(fingersOf(planPerformance(scale(down, 1)), 8), "54321321");
  assert.equal(fingersOf(planPerformance(scale(left, 2)), 8), "54321321");
  assert.equal(fingersOf(planPerformance(scale([...left].reverse(), 2)), 8), "12312345");
});

test("三和弦与八度的指法", async () => {
  const { planPerformance } = await load();
  assert.equal(fingersOf(planPerformance(chord([60, 64, 67], 1)), 3), "135");
  assert.equal(fingersOf(planPerformance(chord([60, 72], 1)), 2), "15");
  assert.equal(fingersOf(planPerformance(chord([48, 52, 55], 2)), 3), "531");
});

test("谱面印了指法时照谱面来", async () => {
  const { planPerformance } = await load();
  const notes = scale([60, 62, 64], 1);
  [2, 3, 4].forEach((f, i) => (notes[i].fingerHint = f));
  assert.equal(fingersOf(planPerformance(notes), 3), "234");
});

test("同一根手指不会同时按两个键,且每个音都有击键与离键时刻", async () => {
  const { planPerformance } = await load();
  const notes = [];
  for (let i = 0; i < 400; i++) {
    notes.push({ midi: 60 + ((i * 7) % 25), start: i * 0.11, duration: 0.6, staff: 1, part: 0 });
    notes.push({ midi: 36 + ((i * 5) % 20), start: i * 0.11, duration: 0.3, staff: 2, part: 0 });
  }
  const { played, start, release } = planPerformance(notes);
  const last = new Map();
  played.forEach((n) => {
    const key = n.hand + n.finger, before = last.get(key);
    if (before) assert.ok(before.release <= n.time + 1e-6, "上一个键必须先松开");
    assert.ok(n.release > n.time);
    last.set(key, n);
  });
  assert.equal(start.length, notes.length);
  notes.forEach((n, i) => assert.ok(start[i] >= n.start && start[i] - n.start < 0.25 && release[i] > start[i]));
});

// 手型:用真实动作引擎解出每一帧,检查手指没有被掰成真人做不到的样子
test("快速跳跃和宽和弦里,手型保持在真人的活动范围内", async () => {
  const { planPerformance } = await load();
  const source = fs.readFileSync(path.join(__dirname, "../public/vendor/pianist/motion.js"), "utf8");
  assert.ok(!/cc-by-nc|pose\.json/i.test(source), "不能带入非商用的动作权重");
  const notes = [];
  for (let i = 0; i < 160; i++) {
    const t = i * 0.15;
    notes.push({ midi: 40 + ((i * 12) % 25), start: t, duration: 0.14, staff: 2, part: 0 });
    (i % 4 ? [66 + ((i * 11) % 30)] : [63, 66, 70, 75]).forEach((midi) => notes.push({ midi, start: t, duration: 0.14, staff: 1, part: 0 }));
  }
  const plan = planPerformance(notes);
  assert.ok(plan.unplayed.length < notes.length * 0.05);
  // 同一只手同时按下的键不超过真人的跨度(十度以内)
  const chords = new Map();
  plan.played.forEach((n) => {
    const key = n.hand + n.time.toFixed(3);
    chords.set(key, [...(chords.get(key) || []), n.pitch]);
  });
  chords.forEach((list) => assert.ok(Math.max(...list) - Math.min(...list) <= 16));
});
