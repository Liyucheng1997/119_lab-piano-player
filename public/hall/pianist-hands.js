// 双手演奏动画:指法计划(fingering.js)→ 动作引擎(vendor/pianist/motion.js)→ 手模(hand-model.js)。
//
// 动作引擎先算手腕和前臂的走向,再让手指在关节活动范围内够到琴键,并保证手指之间、两手之间不穿插,
// 所以手型始终像真人。姿态是「当前演奏时间」的纯函数:暂停、跳转、变速都不会错位。
// 自由弹奏时没有计划:每按一个键就近选手、选指,用同一套引擎重新解一次。
// 引擎的坐标:毫米,x 向右、y 向上(白键表面为 0)、z 朝演奏者(键盘前沿为 0);左手按右手镜像求解。

import * as THREE from "three";
import { createHandMeshes } from "./hand-model.js";
import { Action, Performer, chooseFingers, clonePoseSnapshot, prepare } from "../vendor/pianist/motion.js";
import { keyPos, WHITE_KEY } from "./keys.js";
import { KEYBOARD } from "./grand-piano.js";

const SKIN = new THREE.Color(0xc8967d); // 皮肤贴图的平均色:选了别的肤色时按比例换算
const NAMES = ["left", "right"];
const smoother = (t) => t * t * t * (t * (t * 6 - 15) + 10);

function createPerformer(notes, waiting) {
  const { events, keysDown } = prepare(notes);
  const performer = new Performer(events, true);
  if (waiting) performer.parts.forEach((part) => (part.rest = () => 0)); // 自由弹奏:手一直停在琴键上等着
  return { performer, action: new Action(keysDown) };
}

export async function createPianistHands({ tone }) {
  const { hands: rigs, color } = await createHandMeshes();
  const group = new THREE.Group();
  group.name = "PianistHands";
  group.visible = false;
  group.position.y = KEYBOARD.topY;
  rigs.forEach((r) => group.add(r.mesh, r.sleeve));

  let mode = "live"; // live | plan
  let score = null; // 照谱演奏
  let live = createPerformer([], true); // 自由弹奏
  let current = live;
  let clock = 0; // 自由弹奏的时钟
  // 切换、跳转时从当时的姿态平滑过渡
  let from = null, blendAge = 1, blendTime = 0.5;
  function blend(seconds) {
    from = clonePoseSnapshot(current.performer.snapshot());
    blendAge = 0;
    blendTime = seconds;
  }
  const poses = () => [current.performer.left, current.performer.right];
  current.performer.at(0);

  // ---------- 自由弹奏 ----------
  const played = [[], []]; // 每只手最近弹过的音
  const place = [null, null];
  let nextId = 0;
  const heldBy = (h) => played[h].filter((n) => n.release > 1e5);
  function rebuild(seconds) {
    if (mode === "live") blend(seconds);
    // 还按着的音算作同一个和弦,手才会以它们的中间为重心,而不是追着最后一个音跑
    const notes = played.flatMap((list, h) => {
      const time = Math.max(...heldBy(h).map((n) => n.time));
      return list.map((n) => (n.release > 1e5 ? { ...n, time } : n));
    });
    live = createPerformer(notes.sort((a, b) => a.time - b.time), true);
    if (mode === "live") current = live;
  }
  function press(midi) {
    release(midi, false);
    const x = keyPos(midi) * WHITE_KEY * 1000;
    let best = null;
    NAMES.forEach((name, h) => {
      const side = h ? 1 : -1;
      const held = heldBy(h).map((n) => ({ pitch: n.pitch, finger: n.finger, fresh: clock - n.time < 0.5 }));
      const pick = chooseFingers(name, [midi], held, place[h] || undefined);
      if (!pick) return;
      const here = place[h] ? place[h].centre : 159;
      let cost = Math.abs(pick.place.centre - here) * (held.length ? 1 : 0.5) + held.length * 30; // 空着的手更愿意过来
      const other = place[1 - h] ? place[1 - h].centre * -side : 159 * -side; // 另一只手的位置:别交叉
      cost += Math.max(0, (other - x) * side) * 1.5;
      if (!best || cost < best.cost) best = { cost, h, pick, held };
    });
    if (!best) { // 两只手都占满了:用近的那只手重新起一个把位
      const h = x < 0 ? 0 : 1;
      heldBy(h).forEach((n) => (n.release = clock));
      best = { h, pick: chooseFingers(NAMES[h], [midi], []), held: [] };
    }
    const { h, pick } = best;
    heldBy(h).forEach((n, i) => (n.finger = pick.held[i] ?? n.finger));
    place[h] = pick.place;
    played[h].push({ id: nextId++, pitch: midi, time: clock + 0.02, duration: 1, velocity: 0.7, track: h, channel: 0, hand: NAMES[h], finger: pick.fingers[0], release: 1e6 });
    if (played[h].length > 8) played[h] = played[h].filter((n, i, a) => n.release > 1e5 || i >= a.length - 6);
    rebuild(0.13);
  }
  function release(midi, redraw = true) {
    let hit = false;
    played.forEach((list) => list.forEach((n) => {
      if (n.pitch !== midi || n.release < 1e5) return;
      n.release = Math.max(n.time + 0.03, clock);
      hit = true;
    }));
    if (hit && redraw) rebuild(0.16);
  }

  let presence = 0, presenceGoal = 0;
  const tint = (hex) => {
    const c = new THREE.Color(hex);
    color.setRGB(c.r / SKIN.r, c.g / SKIN.g, c.b / SKIN.b);
  };
  tint(tone);

  return {
    group,
    /** 琴键此刻的下沉量(每键两个数:键、槌);自由弹奏时为 null,由琴键自己动 */
    keyMotion: (songTime) => (mode === "plan" && score ? score.action.at(songTime) : null),
    update(dt, songTime) {
      presence += (presenceGoal - presence) * (1 - Math.exp(-dt * 3.2));
      if (Math.abs(presenceGoal - presence) < 0.002) presence = presenceGoal;
      group.visible = presence > 0.004;
      clock += dt;
      if (!group.visible) return;
      current.performer.at(mode === "plan" ? songTime : clock);
      if (from) {
        blendAge += dt;
        if (blendAge < blendTime) current.performer.blendFrom(from, blendAge / blendTime);
        else from = null;
      }
      const away = 1 - smoother(presence); // 出场、离场:双手从身前抬上来
      group.position.set(0, KEYBOARD.topY - 0.02 * away, 0.36 * away);
      poses().forEach((pose, h) => rigs[h].apply(pose));
    },
    setPlan(plan) {
      if (mode === "plan") blend(0.5);
      score = plan ? createPerformer(plan.played, false) : null;
      if (mode === "plan") current = score || live;
    },
    setMode(m) {
      if (m === mode) return;
      blend(0.5);
      mode = m;
      if (m === "live") {
        played.forEach((list, h) => ((list.length = 0), (place[h] = null)));
        live = createPerformer([], true);
      }
      current = m === "plan" && score ? score : live;
    },
    jump: () => blend(0.35),
    press,
    release,
    releaseAll() {
      const busy = heldBy(0).concat(heldBy(1));
      busy.forEach((n) => (n.release = Math.max(n.time + 0.03, clock)));
      if (busy.length) rebuild(0.16);
    },
    setPresence(on, instant = false) {
      presenceGoal = on ? 1 : 0;
      if (instant) presence = presenceGoal;
    },
    setTone: tint,
    /** 双手中心与张开程度(琴局部坐标,米),给跟拍镜头用 */
    center: () => (poses()[1].origin.x - poses()[0].origin.x) / 2000,
    spread: () => Math.abs(poses()[1].origin.x + poses()[0].origin.x) / 1000,
    handX: (h) => (poses()[h].origin.x * (h ? 1 : -1)) / 1000,
    poses,
  };
}
