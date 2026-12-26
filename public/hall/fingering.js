// 指法规划:把一首曲子的音符分配到左右手的具体手指上。
// 搜索本身由 OpenPiano 的指法引擎完成(vendor/pianist/fingering.js),它按真人的手能张开多大、
// 来不来得及换把来打分;这里只做数据转换。纯计算模块,可直接在 Node 里测试。

import { planPerformance as search } from "../vendor/pianist/fingering.js";

/**
 * @param {{midi:number,start:number,duration:number,staff?:number,part?:number,dyn?:number,fingerHint?:number}[]} notes
 * @param {{start:number,end:number}[]} [pedals]
 * @returns {{ played: object[], start: Float64Array, release: Float64Array, handOf: Int8Array, fingers: Int8Array, unplayed: number[] }}
 *   played:给动作引擎的音符;其余数组与 notes 一一对应
 *   start[i]:实际击键的秒数(一只手够不着的宽和弦会琶音,后面的音晚一点)
 *   release[i]:手指离键的秒数(可能早于时值结束:手要赶去别处,声音由踏板接住)
 *   handOf[i]:0 左手 1 右手 -1 没有手指弹;fingers[i]:0..4 = 拇指..小指
 */
export function planPerformance(notes, pedals = []) {
  const input = [], hints = new Map();
  notes.forEach((n, id) => {
    if (n.midi < 21 || n.midi > 108) return;
    input.push({ id, pitch: n.midi, time: n.start, duration: Math.max(0.03, n.duration), velocity: n.vel || Math.min(1, 0.6 * (n.dyn || 1)), track: (n.part || 0) * 8 + (n.staff || 1), channel: 0 });
    if (n.fingerHint) hints.set(id, n.fingerHint); // 谱面印了指法就照着弹
  });
  const { notes: played, unplayed } = search(input, pedals.map((p) => ({ time: p.start, duration: p.end - p.start, channel: 0 })), hints);
  const plan = {
    played,
    start: Float64Array.from(notes, (n) => n.start),
    release: Float64Array.from(notes, (n) => n.start + n.duration),
    handOf: new Int8Array(notes.length).fill(-1),
    fingers: new Int8Array(notes.length).fill(-1),
    unplayed: unplayed.map((n) => n.id),
  };
  played.forEach((n) => {
    plan.start[n.id] = n.time;
    plan.release[n.id] = n.release;
    plan.handOf[n.id] = n.hand === "left" ? 0 : 1;
    plan.fingers[n.id] = n.finger - 1;
  });
  return plan;
}
