// 双手演奏动画:按指法计划(fingering.js)驱动两只手(hand-model.js),逐指 IK 让指腹真正落在琴键上。
//
// 演奏时手的姿态是「当前演奏时间」的纯函数:暂停、跳转、变速都不会错位。
// 自由弹奏(点琴键 / 电脑键盘)时没有计划,改为就近选手、选指的实时模式。
// 坐标都在钢琴局部空间里(x 向右、y 向上、z 朝演奏者,键盘前沿 z = 0)。

import * as THREE from "three";
import { createHandMeshes } from "./hand-model.js";
import { keyPos, isBlack, FINGER_OFFSET, WHITE_KEY, travelTime } from "./fingering.js";
import { KEYBOARD } from "./grand-piano.js";

const HAND_SCALE = 1.08;
const REST_X = [-0.23, 0.23]; // 没有乐谱时双手的停放位置
const ANCHOR_Z = -0.047; // 中指指尖在白键上的落点
const HOVER_Z = [0.0345, 0.006, 0, 0.005, 0.018]; // 各手指相对中指落点的前后差
const HOVER_Y = [0.004, 0.008, 0.009, 0.008, 0.006]; // 不弹时指腹离键面的高度
const LIFT = [0.011, 0.017, 0.018, 0.016, 0.014]; // 击键前的抬指高度
const WRIST_H = 0.054; // 腕关节高出键面
const PITCH = 0.17; // 手掌前端上扬,形成拱形
const THUMB_UP = new THREE.Vector3(-0.62, 0.74, 0.18).normalize(); // 弹琴时拇指指甲的朝向(右手)

const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const smooth01 = (t) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
const smoother01 = (t) => {
  t = clamp(t, 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
};

// 有序数组里最后一个 key(x) <= t 的下标
function lastAt(list, t, key) {
  let lo = 0, hi = list.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid][key] <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

const keyX = (midi) => keyPos(midi) * WHITE_KEY;
// 白键在黑键之间那一段(窄颈)的中心
const neckX = (() => {
  const cache = {};
  return (midi) => {
    if (cache[midi] === undefined) {
      const x = keyX(midi), half = WHITE_KEY / 2;
      const l = isBlack(midi - 1) ? Math.max(x - half, keyX(midi - 1) + 0.0064) : x - half;
      const r = isBlack(midi + 1) ? Math.min(x + half, keyX(midi + 1) - 0.0064) : x + half;
      cache[midi] = (l + r) / 2;
    }
    return cache[midi];
  };
})();

export async function createPianistHands({ piano, tone = 0xd3a083 }) {
  const skinTone = new THREE.Color(tone);
  const { hands: rigs, skinMat } = await createHandMeshes({ tone: skinTone });
  const group = new THREE.Group();
  group.name = "PianistHands";
  group.visible = false;

  // ---------- 骨架预处理 ----------
  const mat3 = (x, y, z) => new THREE.Matrix4().makeBasis(x, y, z);
  const basisQuat = (dir, up, out = new THREE.Quaternion()) => {
    // 前向 dir、背向 up → 旋转
    const z = dir.clone().negate().normalize();
    const y = up.clone().addScaledVector(z, -up.dot(z)).normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    return out.setFromRotationMatrix(mat3(x, y, z));
  };
  const hands = rigs.map((rig, h) => {
    rig.root.scale.setScalar(HAND_SCALE);
    rig.sleeve.scale.setScalar(HAND_SCALE);
    group.add(rig.root, rig.sleeve);
    const fingers = rig.fingers.map((fg, f) => {
      const [A, B, C] = fg.joints;
      const E = C.clone().addScaledVector(fg.axis, fg.padLen);
      const segs = [[A, B, fg.ups[0]], [B, C, fg.ups[1]], [C, E, fg.ups[2]]];
      return {
        f,
        ids: fg.ids,
        base: A.clone(),
        restBase: A.clone(),
        slide: [0.014, 0.004, 0.003, 0.005, 0.01][f], // 掌骨能跟着往外送的距离(拇指和小指根部最灵活)
        len: segs.map(([p, q]) => p.distanceTo(q)),
        restInv: segs.map(([p, q, up]) => basisQuat(q.clone().sub(p), up).invert()),
        tipOffset: fg.joints[3].clone().sub(C),
        radius: fg.padRadius,
        up: f === 0 ? new THREE.Vector3(THUMB_UP.x * rig.side, THUMB_UP.y, THUMB_UP.z) : new THREE.Vector3(0, 1, 0),
        ratio: f === 0 ? 0.9 : 0.62, // 末节弯曲 / 中节弯曲
        maxBend: f === 0 ? 0.95 : 1.75,
        target: new THREE.Vector3(),
        pressed: 0,
      };
    });
    return {
      h, side: rig.side, rig, fingers,
      wrist: new THREE.Vector3(REST_X[h], KEYBOARD.topY + WRIST_H, 0.12),
      quat: new THREE.Quaternion(),
      live: { x: REST_X[h], deep: 0, notes: new Map(), w: [0, 0, 0, 0, 0], midi: [0, 0, 0, 0, 0], lift: 0, span: 0 },
      shown: null, // 上一帧的显示姿态(模式切换时做过渡)
      rest: REST_X[h],
    };
  });

  // ---------- 键面 ----------
  // (x, z) 处的键面高度:黑键区按离黑键中心的远近平滑抬高
  function surface(x, z) {
    let y = KEYBOARD.topY;
    const depth = smooth01((KEYBOARD.blackFrontZ + 0.006 - z) / 0.012);
    if (depth > 0) {
      const w = x / WHITE_KEY + 26;
      const base = 21 + Math.floor(w / 7) * 12 - 1;
      let near = 1;
      for (let m = base - 2; m <= base + 15; m++) if (isBlack(m)) near = Math.min(near, Math.abs(keyX(m) - x));
      y += KEYBOARD.blackRise * depth * smooth01((0.0135 - near) / 0.006);
    }
    return y;
  }
  // 按键时指尖应该在的位置(跟随琴键当前的下沉量)
  function keyContact(midi, handZ, f, out) {
    const k = piano.keys.get(midi);
    const black = isBlack(midi);
    let z, x;
    if (black) {
      z = clamp(handZ + HOVER_Z[f] - 0.012, -0.092, KEYBOARD.blackFrontZ - 0.017);
      x = keyX(midi);
    } else {
      z = clamp(handZ + HOVER_Z[f], -0.09, -0.0105);
      if (z > -0.075) z = Math.max(z, -0.0455); // 尽量弹在黑键前面的宽处
      x = z < KEYBOARD.blackFrontZ ? neckX(midi) : keyX(midi);
    }
    const drop = k ? Math.sin(k.value * k.maxAngle) * (z + 0.5) : 0;
    return out.set(x, KEYBOARD.topY + (black ? KEYBOARD.blackRise : 0) - drop, z);
  }

  // ---------- IK:求出三节指骨的朝向,让指腹球心落在 target ----------
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  const dir = new THREE.Vector3(), up = new THREE.Vector3(), q1 = new THREE.Quaternion(), joint = new THREE.Vector3();
  const invQ = new THREE.Quaternion();
  function reach(L, b, g) {
    const x = L[0] + L[1] * Math.cos(b) + L[2] * Math.cos(b + g);
    const y = -L[1] * Math.sin(b) - L[2] * Math.sin(b + g);
    return [Math.hypot(x, y), Math.atan2(y, x)];
  }
  function solveFinger(hand, fg) {
    const bones = hand.rig.bones;
    const curl = 0.06;
    v1.copy(fg.target).sub(fg.base.copy(fg.restBase));
    const need = v1.length() - reach(fg.len, 0, curl)[0] * 0.985;
    if (need > 0) {
      fg.base.addScaledVector(v1, (fg.slide * (1 - Math.exp(-need / fg.slide))) / v1.length());
      v1.copy(fg.target).sub(fg.base);
    }
    const dist = v1.length();
    let lo = 0, hi = fg.maxBend;
    let r = reach(fg.len, 0, curl);
    if (dist < r[0]) {
      for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) / 2;
        r = reach(fg.len, mid, mid * fg.ratio + curl);
        if (r[0] > dist) lo = mid;
        else hi = mid;
      }
    }
    const bend = (lo + hi) / 2 * (dist < reach(fg.len, 0, curl)[0] ? 1 : 0);
    r = reach(fg.len, bend, bend * fg.ratio + curl);
    // 弯曲平面:由目标方向与手背方向张成
    e1.copy(v1).normalize();
    v2.copy(fg.up).addScaledVector(e1, -fg.up.dot(e1));
    if (v2.lengthSq() < 1e-6) v2.set(0, 0, 1);
    e2.copy(v2).normalize();
    let ang = -r[1];
    joint.copy(fg.base);
    const angles = [ang, ang - bend, ang - bend - (bend * fg.ratio + curl)];
    for (let i = 0; i < 3; i++) {
      const c = Math.cos(angles[i]), s = Math.sin(angles[i]);
      dir.copy(e1).multiplyScalar(c).addScaledVector(e2, s);
      up.copy(e2).multiplyScalar(c).addScaledVector(e1, -s);
      basisQuat(dir, up, q1).multiply(fg.restInv[i]);
      const bone = bones[fg.ids[i]];
      bone.position.copy(joint);
      bone.quaternion.copy(q1);
      if (i === 2) {
        const tip = bones[fg.ids[3]];
        tip.quaternion.copy(q1);
        tip.position.copy(fg.tipOffset).applyQuaternion(q1).add(joint);
      }
      joint.addScaledVector(dir, fg.len[i]);
    }
    return Math.max(0, dist - reach(fg.len, 0, curl)[0]); // 够不着的距离
  }

  // ---------- 计划 → 某一时刻的手位 ----------
  let plan = null;
  let mode = "live"; // live | plan
  let switchAge = 10; // 距上次切换 / 跳转过去的秒数

  function anchorRaw(kfs, t, rate, out) {
    const i = lastAt(kfs, t, "t");
    if (i < 0) {
      out[0] = kfs[0].x; out[1] = kfs[0].deep; out[2] = 0; out[3] = kfs[0].span;
      return out;
    }
    const a = kfs[i], b = kfs[i + 1];
    out[0] = a.x; out[1] = a.deep; out[2] = 0; out[3] = a.span;
    if (!b) return out;
    const dist = Math.abs(b.x - a.x);
    const gap = b.t - a.t;
    const travel = Math.min(travelTime(dist) * rate, gap * 0.92);
    const end = b.t - Math.min(0.03 * rate, gap * 0.1);
    // 音弹完就从容地过去;来不及时提前离开(声音由踏板接住)
    const start = Math.min(Math.max(a.hold, end - Math.max(travel, gap * 0.45)), end - travel);
    if (t <= start) return out;
    const u = smoother01((t - start) / (end - start));
    out[0] = lerp(a.x, b.x, u);
    out[1] = lerp(a.deep, b.deep, u);
    out[3] = lerp(a.span, b.span, u);
    out[2] = Math.sin(Math.PI * u) * Math.min(0.05, 0.012 + dist * 0.13) * smooth01((dist - 0.03) / 0.09);
    return out;
  }
  // 平滑窗口只往将来看:击键那一刻手已经到位,离开时略微提前起步
  const TAPS = [[0, 0.3], [0.018, 0.3], [0.036, 0.25], [0.055, 0.15]];
  const tapOut = [0, 0, 0, 0];
  function planPose(hand, t, rate, pose) {
    const kfs = plan.hands[hand.h].keyframes;
    pose.lift = 0;
    pose.span = 0;
    pose.dip = 0;
    if (!kfs.length) {
      pose.x = hand.rest;
      pose.deep = 0;
      pose.idle = 1;
    } else {
      let x = 0, deep = 0, lift = 0, span = 0;
      for (const [d, w] of TAPS) {
        anchorRaw(kfs, t + d * rate, rate, tapOut);
        x += tapOut[0] * w;
        deep += tapOut[1] * w;
        lift += tapOut[2] * w;
        span += tapOut[3] * w;
      }
      pose.x = x;
      pose.deep = deep;
      pose.lift = lift;
      pose.span = span;
      // 击键瞬间手腕轻轻一沉
      const i = lastAt(kfs, t, "t");
      if (i >= 0) {
        const age = (t - kfs[i].t) / rate;
        pose.dip = Math.exp(-age * 9) * smooth01(age / 0.05);
      }
      const next = kfs[i + 1];
      const lastHold = i >= 0 ? kfs[i].hold : -1e9;
      // 长休止里双手放松
      pose.idle = smooth01((t - lastHold) / rate / 1.2) * smooth01(((next ? next.t : t + 9) - t) / rate / 0.9);
    }
    const strikes = plan.hands[hand.h].strikes;
    for (let f = 0; f < 5; f++) {
      const list = strikes[f];
      const st = pose.fingers[f];
      st.a = st.b = 0;
      st.wa = st.wb = 0;
      st.h = 0;
      st.down = 0;
      const i = lastAt(list, t, "on");
      const cur = i >= 0 ? list[i] : null;
      const nxt = list[i + 1];
      if (cur && t < cur.off) {
        st.a = cur.midi;
        st.wa = 1;
        st.down = 1;
        continue;
      }
      if (cur) {
        const s = (t - cur.off) / rate;
        st.a = cur.midi;
        st.wa = 1 - smooth01(s / 0.16);
        st.h += 0.008 * Math.sin(Math.PI * clamp(s / 0.2, 0, 1));
      }
      if (nxt) {
        const till = (nxt.on - t) / rate;
        const free = cur ? (nxt.on - cur.off) / rate : 1;
        const prep = Math.min(0.24, Math.max(0.045, free * 0.9));
        if (till < prep) {
          const p = 1 - till / prep;
          st.b = nxt.midi;
          st.wb = smooth01(p / 0.62);
          const amp = LIFT[f] * clamp(prep / 0.2, 0.3, 1);
          st.h += amp * (p < 0.58 ? smooth01(p / 0.58) : 1 - Math.pow((p - 0.58) / 0.42, 1.7));
        }
      }
    }
  }

  // ---------- 实时模式(自由弹奏) ----------
  function livePress(midi) {
    const x = keyX(midi);
    // 选手:离得近、别交叉;选指:让手移动最少,并保持手指次序
    let best = null;
    hands.forEach((hand) => {
      const other = hands[1 - hand.h];
      for (let f = 0; f < 5; f++) {
        if ([...hand.live.notes.values()].includes(f)) continue;
        const natural = hand.live.x + hand.side * FINGER_OFFSET[f] * WHITE_KEY;
        let cost = Math.abs(x - natural) * 10 + (isBlack(midi) && f === 0 ? 0.25 : 0) + (f === 3 ? 0.03 : f === 4 ? 0.05 : 0);
        hand.live.notes.forEach((g, m) => {
          const d = (x - keyX(m)) * hand.side;
          if (d > 0 !== f > g) cost += 3;
          const span = Math.abs(d) / WHITE_KEY / Math.max(1, Math.abs(f - g));
          if (span > 2.2 && !(f === 0 || g === 0)) cost += span;
          if (Math.abs(d) > WHITE_KEY * 8.6) cost += 6;
        });
        const crossing = hand.h === 0 ? x - other.live.x : other.live.x - x;
        if (crossing > 0) cost += crossing * 8;
        if (!best || cost < best.cost) best = { cost, hand, f };
      }
    });
    if (!best) return;
    const { hand, f } = best;
    hand.live.notes.set(midi, f);
    hand.live.midi[f] = midi;
    let sum = 0, deep = 0;
    hand.live.notes.forEach((g, m) => {
      sum += keyX(m) - hand.side * FINGER_OFFSET[g] * WHITE_KEY;
      if (isBlack(m)) deep = Math.max(deep, g === 0 ? 1 : g === 4 ? 0.7 : 0.4);
    });
    const goal = sum / hand.live.notes.size;
    const comfortable = Math.abs(goal - hand.live.goalX) < 0.012;
    if (!comfortable) hand.live.goalX = goal;
    hand.live.goalDeep = deep;
    hand.live.dipAge = 0;
  }
  function liveRelease(midi) {
    hands.forEach((hand) => hand.live.notes.delete(midi));
  }
  hands.forEach((hand) => {
    hand.live.goalX = hand.live.x;
    hand.live.goalDeep = 0;
    hand.live.dipAge = 9;
  });
  function livePose(hand, dt, pose) {
    const l = hand.live;
    const k = 1 - Math.exp(-dt * 16);
    const before = l.x;
    l.x += (l.goalX - l.x) * k;
    l.deep += (l.goalDeep - l.deep) * k;
    l.dipAge += dt;
    l.lift += (clamp((Math.abs(l.x - before) / Math.max(dt, 1e-3) - 0.25) * 0.03, 0, 0.03) - l.lift) * (1 - Math.exp(-dt * 14));
    pose.x = l.x;
    pose.deep = l.deep;
    pose.lift = l.lift;
    let lo = Infinity, hi = -Infinity;
    l.notes.forEach((_, m) => {
      lo = Math.min(lo, keyX(m));
      hi = Math.max(hi, keyX(m));
    });
    l.span += (clamp(((hi - lo) / WHITE_KEY - 4.5) / 3, 0, 1) - l.span) * k;
    pose.span = l.span;
    pose.dip = Math.exp(-l.dipAge * 9) * smooth01(l.dipAge / 0.05);
    pose.idle = smooth01((l.dipAge - 0.6) / 1.2);
    const held = new Set(l.notes.values());
    for (let f = 0; f < 5; f++) {
      const st = pose.fingers[f];
      const on = held.has(f);
      l.w[f] += ((on ? 1 : 0) - l.w[f]) * (1 - Math.exp(-dt * (on ? 48 : 13)));
      st.a = l.midi[f];
      st.wa = l.midi[f] ? l.w[f] : 0;
      st.b = 0;
      st.wb = 0;
      st.down = on ? 1 : 0;
      st.h = on ? 0 : 0.01 * Math.sin(Math.PI * l.w[f]);
    }
  }

  // ---------- 组装一帧 ----------
  const poses = hands.map(() => ({ x: 0, deep: 0, span: 0, lift: 0, dip: 0, idle: 0, fingers: Array.from({ length: 5 }, () => ({ a: 0, b: 0, wa: 0, wb: 0, h: 0, down: 0 })) }));
  const euler = new THREE.Euler(0, 0, 0, "YXZ");
  const hover = new THREE.Vector3(), contact = new THREE.Vector3(), elbow = new THREE.Vector3(), short = new THREE.Vector3();
  const sleeveQ = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);
  const worldTargets = hands.map(() => Array.from({ length: 5 }, () => new THREE.Vector3()));
  const smoothed = hands.map(() => ({ x: null, z: 0, y: 0, yaw: 0, roll: 0, fingers: Array.from({ length: 5 }, () => new THREE.Vector3()) }));
  let presence = 0, presenceGoal = 0;
  let clockT = 0;

  function update(dt, songTime, rate = 1) {
    presence += (presenceGoal - presence) * (1 - Math.exp(-dt * 3.2));
    if (Math.abs(presenceGoal - presence) < 0.002) presence = presenceGoal;
    group.visible = presence > 0.004;
    if (!group.visible) return;
    clockT += dt;
    switchAge += dt;
    // 刚切换模式 / 跳转时平滑追上去,之后完全贴合
    const follow = switchAge > 0.7 ? 1 : 1 - Math.exp(-dt * (7 + 160 * switchAge * switchAge));

    hands.forEach((hand, h) => {
      const pose = poses[h];
      if (mode === "plan" && plan) planPose(hand, songTime, rate, pose);
      else livePose(hand, dt, pose);
    });
    // 两手靠得太近时错开:右手略高略深,左手略低略靠外
    const gap = poses[1].x - poses[0].x;
    const crowd = smooth01((0.15 - gap) / 0.13);

    hands.forEach((hand, h) => {
      const pose = poses[h];
      const s = hand.side;
      const sm = smoothed[h];
      const breathe = Math.sin(clockT * 1.15 + h * 1.7);
      const anchorZ = ANCHOR_Z - 0.036 * pose.deep + (h === 0 ? 0.012 : -0.012) * crowd;
      const x = pose.x;

      // 前臂方向 → 手的偏转
      elbow.set(s * 0.34 + (x - s * 0.25) * 0.3, KEYBOARD.topY + 0.03, 0.42);
      const forearmYaw = Math.atan2(elbow.x - x, 0.3);
      let press = 0;
      for (let f = 0; f < 5; f++) press += pose.fingers[f].down * (f - 2) * 0.012;
      const yaw = clamp(forearmYaw * 0.5, -0.42, 0.42);
      const roll = -s * (0.05 + press) + 0.006 * breathe;
      const relax = pose.idle;

      if (sm.x === null) Object.assign(sm, { x, z: anchorZ, y: 0, yaw, roll });
      sm.x += (x - sm.x) * follow;
      sm.z += (anchorZ - sm.z) * follow;
      sm.yaw += (yaw - sm.yaw) * Math.min(follow, 1 - Math.exp(-dt * 18));
      sm.roll += (roll - sm.roll) * Math.min(follow, 1 - Math.exp(-dt * 14));
      const yOff = pose.lift - 0.0055 * pose.dip + 0.0012 * breathe - 0.004 * relax + (h === 1 ? 0.012 : -0.004) * crowd;
      sm.y += (yOff - sm.y) * Math.min(follow, 1 - Math.exp(-dt * 40));

      // 出场 / 离场:双手从身前抬上来
      const away = 1 - smoother01(presence);

      // 五个指尖的目标(指腹接触点)
      const cy = Math.cos(sm.yaw * 0.55), sy = Math.sin(sm.yaw * 0.55);
      for (let f = 0; f < 5; f++) {
        const fg = hand.fingers[f];
        const st = pose.fingers[f];
        const ox = s * FINGER_OFFSET[f] * WHITE_KEY * (f === 0 ? 0.96 : 0.94), oz = HOVER_Z[f];
        hover.set(sm.x + ox * cy + oz * sy, 0, sm.z + oz * cy - ox * sy);
        hover.y = surface(hover.x, hover.z) + HOVER_Y[f] * (1 - 0.45 * relax) + sm.y * 0.9 + 0.0012 * Math.sin(clockT * 1.7 + f * 1.3 + h);
        const tgt = worldTargets[h][f].copy(hover);
        if (st.wa > 0) tgt.lerp(keyContact(st.a, sm.z, f, contact), st.wa);
        if (st.wb > 0) tgt.lerp(keyContact(st.b, sm.z, f, contact), st.wb);
        tgt.y += st.h;
        // 任何时候都不穿过键面
        if (!st.down) tgt.y = Math.max(tgt.y, surface(tgt.x, tgt.z) - KEYBOARD.dip * 0.2);
        const sf = sm.fingers[f];
        if (sf.lengthSq() === 0) sf.copy(tgt);
        sf.lerp(tgt, follow);
        tgt.copy(sf);
      }

      // 手腕
      euler.set(PITCH - 0.07 * pose.span - 0.1 * clamp(sm.y / 0.05, -0.2, 1), sm.yaw, sm.roll);
      hand.quat.setFromEuler(euler);
      const mid = hand.fingers[2].base;
      v1.set(mid.x, mid.y, mid.z - 0.06 + 0.006 * pose.span).multiplyScalar(HAND_SCALE).applyQuaternion(hand.quat);
      hand.wrist.set(sm.x - v1.x, KEYBOARD.topY + WRIST_H - 0.011 * pose.span + sm.y + 0.006 * pose.deep, sm.z - v1.z);
      invQ.copy(hand.quat).invert();

      // 够不着就让手掌跟过去一点,再解一次
      for (let pass = 0; pass < 5; pass++) {
        short.set(0, 0, 0);
        let n = 0;
        for (let f = 0; f < 5; f++) {
          const fg = hand.fingers[f];
          v2.copy(worldTargets[h][f]);
          v2.y += fg.radius * HAND_SCALE;
          const miss = v1.copy(v2);
          fg.target.copy(v2).sub(hand.wrist).applyQuaternion(invQ).divideScalar(HAND_SCALE);
          const lack = solveFinger(hand, fg);
          const want = smooth01((Math.max(pose.fingers[f].wa, pose.fingers[f].wb) - 0.2) / 0.7); // 越接近击键越要够到
          if (lack > 0.0003 && want > 0) {
            miss.copy(fg.target).sub(fg.base).setLength(lack * HAND_SCALE * want).applyQuaternion(hand.quat);
            short.add(miss);
            n += want;
          }
        }
        if (!n || pass === 4) break;
        short.multiplyScalar(0.9 / Math.max(1, n));
        hand.wrist.x += short.x;
        hand.wrist.z += short.z;
        hand.wrist.y += short.y * 0.8;
      }

      const root = hand.rig.root;
      root.position.copy(hand.wrist);
      root.quaternion.copy(hand.quat);
      root.position.y += -0.02 * away;
      root.position.z += 0.34 * away;
      root.position.x += s * 0.06 * away;

      // 袖子:沿前臂方向
      const sleeve = hand.rig.sleeve;
      sleeve.position.copy(root.position);
      elbow.y += 0.02;
      elbow.z = Math.max(elbow.z, hand.wrist.z + 0.26);
      v1.copy(elbow).sub(hand.wrist).normalize();
      sleeveQ.setFromUnitVectors(Z, v1);
      sleeve.quaternion.copy(sleeveQ);
    });
  }

  return {
    group,
    update,
    hands,
    setPlan(p) {
      plan = p;
      hands.forEach((hand) => {
        const kfs = p && p.hands[hand.h].keyframes;
        const other = p && p.hands[1 - hand.h].keyframes;
        // 单手曲目:另一只手停在旁边,别挡路
        hand.rest = kfs && kfs.length ? kfs[0].x : other && other.length ? clamp(Math.min(...other.map((k) => k.x)) - 0.24, -0.45, 0.1) : REST_X[hand.h];
        if (hand.h === 1 && kfs && !kfs.length && other && other.length) hand.rest = clamp(Math.max(...other.map((k) => k.x)) + 0.24, -0.1, 0.45);
        hand.live.goalX = hand.rest;
        hand.live.goalDeep = 0;
      });
    },
    setMode(m) {
      if (m === mode) return;
      if (m === "live") {
        hands.forEach((hand, h) => {
          hand.live.notes.clear();
          hand.live.x = poses[h].x || hand.rest;
          hand.live.w.fill(0);
          hand.live.goalX = hand.rest;
        });
      }
      mode = m;
      switchAge = 0;
    },
    jump() {
      switchAge = 0;
    },
    press: livePress,
    release: liveRelease,
    releaseAll() {
      hands.forEach((hand) => hand.live.notes.clear());
    },
    setPresence(on, instant = false) {
      presenceGoal = on ? 1 : 0;
      if (instant) presence = presenceGoal;
    },
    setTone(hex) {
      skinMat.color.set(hex);
    },
    // 双手中心(镜头跟随用)
    center() {
      return (poses[0].x + poses[1].x) / 2;
    },
    spread() {
      return Math.abs(poses[1].x - poses[0].x);
    },
    handX: (h) => poses[h].x,
    // 调试:指腹与目标的误差(米)
    errors() {
      return hands.map((hand, h) => hand.fingers.map((fg, f) => {
        const p = new THREE.Vector3(0, 0, 0);
        const bone = hand.rig.bones[fg.ids[2]];
        const d = fg.tipOffset.clone().setLength(fg.len[2]).applyQuaternion(bone.quaternion);
        p.copy(bone.position).add(d).multiplyScalar(HAND_SCALE).applyQuaternion(hand.quat).add(hand.wrist);
        const t = worldTargets[h][f].clone();
        t.y += fg.radius * HAND_SCALE;
        return { d: p.distanceTo(t), down: poses[h].fingers[f].down };
      }));
    },
  };
}
