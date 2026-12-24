// 指法规划:把一首曲子的音符分配到左右手的具体手指上,并给出每只手随时间移动的位置。
// 纯计算模块,不依赖 three.js / DOM,可直接在 Node 里测试。
//
// 思路:
//   1. 先按谱表(高音谱表 = 右手、低音谱表 = 左手)分手;一只手够不着的音,能交给另一只手就交过去。
//   2. 每只手用集束搜索(beam search)选指法:代价 = 手指伸展 + 换把距离 + 穿指/跨指 + 弱指 + 拇指上黑键…
//      左手做镜像处理,与右手共用同一套代价函数。
//   3. 根据选定的手指反推手掌位置,得到每只手的移动关键帧。

export const WHITE_KEY = 0.02355; // 白键宽(米),与 grand-piano.js 一致
const WHITE_OF_PC = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const BLACK_PC = new Set([1, 3, 6, 8, 10]);
const BLACK_SHIFT = { 1: -0.1, 3: 0.1, 6: -0.13, 8: 0, 10: 0.13 };
export const isBlack = (m) => BLACK_PC.has(((m % 12) + 12) % 12);

// 琴键中心的横坐标,单位 = 白键宽,0 = 键盘正中
export function keyPos(midi) {
  const pc = ((midi % 12) + 12) % 12;
  const white = Math.floor(midi / 12) * 7 + WHITE_OF_PC[pc] - 12; // A0 = 0 号白键
  return (BLACK_PC.has(pc) ? white + 1 + BLACK_SHIFT[pc] : white + 0.5) - 26;
}

// 手自然放在键盘上时,五个手指相对中指的位置(白键宽)。手指编号 0..4 = 拇指..小指
export const FINGER_OFFSET = [-2.05, -1, 0, 1, 2];
const MAX_SPAN = [
  // MAX_SPAN[a][b]:手指 a 与 b(a < b)之间最大可伸展的白键数
  [0, 4.3, 5.4, 6.3, 8.4],
  [0, 0, 2.1, 3.4, 5.2],
  [0, 0, 0, 2.05, 3.6],
  [0, 0, 0, 0, 2.2],
];
const HAND_REACH = 8.6; // 一只手同时按住的最大跨度(白键数,约九到十度)
const EPS = 0.018; // 同时起音的判定窗口(秒)

const COMBOS = (() => {
  const out = [[], [], [], [], [], []];
  for (let mask = 1; mask < 32; mask++) {
    const c = [];
    for (let f = 0; f < 5; f++) if (mask & (1 << f)) c.push(f);
    out[c.length].push(c);
  }
  return out;
})();

function stretchCost(fa, pa, fb, pb) {
  // 两个手指同时按着 pa / pb(右手坐标系)时的不舒服程度
  if (fa > fb) return stretchCost(fb, pb, fa, pa);
  const d = pb - pa;
  if (d <= 0.2) return 14 + (0.2 - d) * 6; // 手指次序颠倒
  const natural = FINGER_OFFSET[fb] - FINGER_OFFSET[fa];
  const max = MAX_SPAN[fa][fb];
  let c = 0;
  if (d > max) c += 12 + (d - max) * 10;
  const slack = fa === 0 ? 0.45 : 0.35;
  const diff = Math.abs(d - natural) - slack;
  if (diff > 0) c += diff * diff * (fa === 0 ? 0.16 : 0.9) + diff * 0.15;
  if (d < natural - slack) c += (natural - slack - d) * 0.35; // 手指挤在一起
  return c;
}

// ---------- 分手 ----------
function assignHands(notes) {
  const parts = new Map(); // part -> { staves:Set, sum, n }
  notes.forEach((n) => {
    const key = n.part || 0;
    if (!parts.has(key)) parts.set(key, { staves: new Set(), sum: 0, n: 0 });
    const p = parts.get(key);
    p.staves.add(n.staff || 1);
    p.sum += n.midi;
    p.n++;
  });
  const grand = [...parts].find(([, p]) => p.staves.size > 1);
  const byPitch = [...parts].sort((a, b) => a[1].sum / a[1].n - b[1].sum / b[1].n).map(([k]) => k);
  const preferred = (n) => {
    const part = n.part || 0;
    if (grand && part === grand[0]) return (n.staff || 1) >= 2 ? 0 : 1;
    if (parts.size === 1) return n.midi < 45 ? 0 : 1; // 单行旋律谱:右手弹,极低音才交给左手
    if (!grand && parts.size === 2) return byPitch[0] === part ? 0 : 1;
    return n.midi < 60 ? 0 : 1;
  };

  const order = notes.map((_, i) => i).sort((a, b) => notes[a].start - notes[b].start || notes[a].midi - notes[b].midi);
  const events = [[], []]; // 每只手的起音事件:{ t, notes:[noteIndex…] }
  const held = [[], []]; // 每只手当前按着的音 { midi, until }
  const center = [keyPos(48), keyPos(72)];
  const unplayed = [];

  let i = 0;
  while (i < order.length) {
    const t = notes[order[i]].start;
    const group = [];
    while (i < order.length && notes[order[i]].start - t < EPS) group.push(order[i++]);
    const taken = [[], []];
    const seen = new Set();
    const spanWith = (h, midi) => {
      const ps = taken[h].map((k) => keyPos(notes[k].midi));
      ps.push(keyPos(midi));
      return Math.max(...ps) - Math.min(...ps);
    };
    const fits = (h, midi) => taken[h].length < 5 && spanWith(h, midi) <= HAND_REACH;
    // 右手从高往低拿(旋律优先),左手从低往高拿(低音优先)
    const lists = [group.filter((k) => preferred(notes[k]) === 0), group.filter((k) => preferred(notes[k]) === 1).reverse()];
    const left = [];
    lists.forEach((list, h) =>
      list.forEach((k) => {
        if (seen.has(notes[k].midi)) return; // 两个声部写了同一个音:只需要一根手指
        seen.add(notes[k].midi);
        if (fits(h, notes[k].midi)) taken[h].push(k);
        else left.push([k, 1 - h]);
      })
    );
    left.forEach(([k, h]) => {
      const near = Math.abs(keyPos(notes[k].midi) - (taken[h].length ? keyPos(notes[taken[h][0]].midi) : center[h])) < 14;
      if (near && fits(h, notes[k].midi)) taken[h].push(k);
      else unplayed.push(k);
    });
    taken.forEach((list, h) => {
      if (!list.length) return;
      list.sort((a, b) => notes[a].midi - notes[b].midi);
      center[h] = list.reduce((s, k) => s + keyPos(notes[k].midi), 0) / list.length;
      held[h] = held[h].filter((x) => x.until > t);
      events[h].push({ t, notes: list });
    });
  }
  return { events, unplayed };
}

// ---------- 单手指法 ----------
const BEAM = 28;

function fingerHand(notes, events, hand) {
  const mirror = hand === 0 ? -1 : 1; // 左手镜像成右手坐标
  const pos = (m) => keyPos(m) * mirror;
  let beam = [{ cost: 0, x: null, busy: [null, null, null, null, null], last: null, t: -10, prev: null, assign: null }];

  events.forEach((ev) => {
    // 右手坐标系里按位置从小到大排(左手 = 从高音到低音)
    const list = ev.notes.map((k) => ({ k, midi: notes[k].midi, p: pos(notes[k].midi), hint: notes[k].fingerHint || 0 })).sort((a, b) => a.p - b.p);
    const until = list.map((x) => notes[x.k].start + notes[x.k].duration);
    const next = [];
    const combos = COMBOS[list.length];
    for (const st of beam) {
      const dt = Math.max(0.03, ev.t - st.t);
      for (const combo of combos) {
        let cost = st.cost;
        let sum = 0;
        for (let i = 0; i < list.length; i++) {
          const f = combo[i];
          const black = isBlack(list[i].midi);
          sum += list[i].p - FINGER_OFFSET[f];
          if (f === 3) cost += 0.12;
          if (f === 4) cost += black ? 0.4 : list.length > 1 ? 0.04 : 0.16;
          if (f === 0 && black) cost += list.length > 1 ? 0.35 : 1.1;
          if (list[i].hint && list[i].hint - 1 !== f) cost += 5; // 谱面印了指法就照着弹
          for (let j = i + 1; j < list.length; j++) cost += stretchCost(f, list[i].p, combo[j], list[j].p) * (j === i + 1 ? 1 : 0.5);
        }
        let n = list.length;
        // 仍然按着的长音:那根手指不能挪走
        for (let f = 0; f < 5; f++) {
          const b = st.busy[f];
          if (!b || b.until <= ev.t + 0.03) continue;
          const i = combo.indexOf(f);
          if (i >= 0) {
            if (b.midi !== list[i].midi) cost += Math.min(6, 1.2 + (b.until - ev.t) * 4);
          } else {
            let worst = 0;
            for (let q = 0; q < list.length; q++) worst = Math.max(worst, stretchCost(f, pos(b.midi), combo[q], list[q].p));
            cost += Math.min(worst, 7);
            sum += pos(b.midi) - FINGER_OFFSET[f];
            n++;
          }
        }
        const x = sum / n;
        // 换把:距离越远、时间越紧,代价越大
        if (st.x !== null) {
          const d = Math.abs(x - st.x);
          const hurry = Math.min(3, Math.max(0.35, 0.3 / dt));
          cost += d * 0.42 * hurry + (d > 0.6 ? 0.25 : 0);
        }
        // 与上一组音的衔接
        if (st.last && dt < 1.2) {
          const a = st.last;
          if (a.length === 1 && list.length === 1) {
            const fa = a[0].f, fb = combo[0], dp = list[0].p - a[0].p;
            if (fa === fb) {
              if (Math.abs(dp) > 0.01) cost += dt < 0.6 ? 3.2 : 1.2;
              else if (dt < 0.14) cost += 0.8; // 快速同音反复:换指更自然
            } else if (Math.abs(dp) < 0.01) {
              cost += dt < 0.14 ? 0 : 1.2;
            } else if (dp > 0 !== fb > fa) {
              // 穿指 / 跨指:只有拇指参与才自然
              if (fb === 0 && dp > 0 && fa < 4) cost += 0.55 + (isBlack(list[0].midi) ? 1.5 : 0) + (isBlack(a[0].midi) ? -0.25 : 0) + Math.abs(dp - 1) * 0.6;
              else if (fa === 0 && dp < 0 && fb < 4) cost += 0.55 + (isBlack(a[0].midi) ? 1.2 : 0) + (isBlack(list[0].midi) ? -0.25 : 0) + Math.abs(-dp - 1) * 0.6;
              else cost += 7;
            } else {
              cost += Math.min(6, stretchCost(fa, a[0].p, fb, list[0].p)) * 0.7;
            }
          } else {
            for (let i = 0; i < list.length; i++) {
              for (const o of a) if (o.f === combo[i] && Math.abs(o.p - list[i].p) > 0.01) cost += dt < 0.35 ? 0.9 : 0.3;
            }
          }
        }
        next.push({ cost, x, combo, st });
      }
    }
    next.sort((a, b) => a.cost - b.cost);
    const seen = new Set();
    const kept = [];
    for (const c of next) {
      const key = c.combo.join("") + "|" + (c.st.assign ? c.st.assign.join("") : "") + "|" + Math.round(c.x * 4);
      if (seen.has(key)) continue;
      seen.add(key);
      const busy = c.st.busy.slice();
      c.combo.forEach((f, i) => (busy[f] = { midi: list[i].midi, until: until[i] }));
      kept.push({
        cost: c.cost, x: c.x, busy, t: ev.t, prev: c.st, assign: c.combo,
        last: list.map((l, i) => ({ p: l.p, midi: l.midi, f: c.combo[i] })), list,
      });
      if (kept.length >= BEAM) break;
    }
    beam = kept;
  });

  // 回溯
  const path = [];
  for (let s = beam[0]; s && s.assign; s = s.prev) path.push(s);
  return path.reverse();
}

// 手移动 dist 米需要的时间(秒),动画与计划共用
export const travelTime = (dist) => 0.09 + 0.5 * Math.sqrt(dist);

// 按 on 排序的击键表里,第一个 on > t 的下标
function firstAfter(list, t) {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].on <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ---------- 对外:整首曲子的双手计划 ----------
/**
 * @param {{midi:number,start:number,duration:number,staff?:number,part?:number,fingerHint?:number}[]} notes
 * @returns {{ hands: [HandPlan, HandPlan], fingers: Int8Array, handOf: Int8Array, release: Float64Array }}
 *   hands[0] = 左手,hands[1] = 右手
 *   HandPlan.keyframes: [{ t, x, deep, span, hold }] 手掌位置(米)、入键深度、张开程度、可离开时刻
 *   HandPlan.strikes[f]: [{ midi, on, off }]     每根手指的击键时间表(按时间排序)
 *   release[i]:手指实际离键的秒数(可能早于音符时值结束:手要赶去别处时由踏板接住声音)
 */
export function planPerformance(notes) {
  const { events, unplayed } = assignHands(notes);
  const fingers = new Int8Array(notes.length).fill(-1);
  const handOf = new Int8Array(notes.length).fill(-1);
  const release = Float64Array.from(notes, (n) => n.start + n.duration);

  const hands = events.map((evs, h) => {
    const mirror = h === 0 ? -1 : 1;
    const strikes = [[], [], [], [], []];
    const keyframes = [];
    if (!evs.length) return { strikes, keyframes };
    const path = fingerHand(notes, evs, h);
    path.forEach((s) => {
      s.list.forEach((l, i) => {
        const f = s.assign[i];
        const n = notes[l.k];
        fingers[l.k] = f;
        handOf[l.k] = h;
        strikes[f].push({ midi: l.midi, on: n.start, off: n.start + Math.max(0.05, n.duration), k: l.k });
      });
    });
    // 同一根手指:下一次击键之前必须先离键
    strikes.forEach((list) => {
      for (let i = 0; i < list.length - 1; i++) {
        const gap = list[i + 1].on - list[i].on;
        const latest = list[i + 1].on - Math.min(0.07, gap * 0.35);
        if (list[i].off > latest) list[i].off = latest;
      }
    });
    // 手掌位置:所有正在按住的手指共同决定;跨度太大时放掉最老的长音(交给踏板)
    path.forEach((s) => {
      const active = [];
      strikes.forEach((list, f) => {
        const cur = list[firstAfter(list, s.t + EPS) - 1];
        if (cur && cur.off > s.t + 0.03) active.push({ f, cur, p: keyPos(cur.midi) * mirror });
      });
      const fresh = active.filter((a) => a.cur.on >= s.t - EPS);
      for (const a of active) {
        if (fresh.includes(a)) continue;
        const bad = fresh.some((b) => {
          const lo = a.f < b.f ? a : b, hi = a.f < b.f ? b : a;
          const d = hi.p - lo.p;
          return d > MAX_SPAN[lo.f][hi.f] + 0.7 || d < -1.2;
        });
        if (bad) {
          a.cur.off = Math.max(a.cur.on + 0.05, Math.min(a.cur.off, s.t - 0.06));
          a.drop = true;
        }
      }
      const use = active.filter((a) => !a.drop);
      const src = use.length ? use : active;
      const x = src.reduce((sum, a) => sum + a.p - FINGER_OFFSET[a.f], 0) / Math.max(1, src.length);
      let deep = 0; // 拇指/小指落在黑键上时,整只手要往琴键深处送
      src.forEach((a) => {
        if (isBlack(a.cur.midi)) deep = Math.max(deep, a.f === 0 ? 1 : a.f === 4 ? 0.7 : 0.4);
      });
      const ps = src.map((a) => a.p);
      const span = Math.max(0, Math.min(1, (Math.max(...ps) - Math.min(...ps) - 4.5) / 3)); // 0 = 自然手型 1 = 完全张开
      keyframes.push({ t: s.t, x: x * mirror * WHITE_KEY, deep, span, hold: 0 });
    });
    // 要跳去远处时,手指提前离键(声音由踏板接住),给手留出路上的时间
    for (let i = 0; i + 1 < keyframes.length; i++) {
      const a = keyframes[i], b = keyframes[i + 1];
      const dist = Math.abs(b.x - a.x);
      if (dist < 0.035) continue;
      const leave = b.t - Math.min(travelTime(dist) + 0.05, (b.t - a.t) * 0.72);
      strikes.forEach((list) => {
        for (let q = firstAfter(list, b.t) - 1; q >= 0 && q >= firstAfter(list, b.t) - 2; q--) {
          const x = list[q];
          if (x.on >= b.t - EPS || x.off <= leave) continue;
          // 新位置仍然够得着的长音继续按住
          const f = strikes.indexOf(list);
          const natural = b.x + (h === 0 ? -1 : 1) * FINGER_OFFSET[f] * WHITE_KEY;
          if (x.off > b.t && Math.abs(keyPos(x.midi) * WHITE_KEY - natural) < 0.05) continue;
          x.off = Math.max(x.on + Math.min(0.05, (b.t - x.on) * 0.35), Math.min(x.off, leave));
        }
      });
    }
    // hold:这个位置上最后一个音离键的时刻,手从这时才开始移动
    keyframes.forEach((kf, i) => {
      const nextT = i + 1 < keyframes.length ? keyframes[i + 1].t : Infinity;
      let hold = kf.t;
      strikes.forEach((list) => {
        const x = list[firstAfter(list, kf.t + EPS) - 1];
        if (x && x.on >= kf.t - EPS) hold = Math.max(hold, Math.min(x.off, nextT));
      });
      kf.hold = hold;
    });
    strikes.forEach((list) => list.forEach((x) => (release[x.k] = x.off)));
    return { strikes, keyframes };
  });

  return { hands, fingers, handOf, release, unplayed };
}
