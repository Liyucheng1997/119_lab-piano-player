// 沉浸演奏模式:坐到琴前,看着一双手照谱演奏。
//   · 双手(hand-model.js / pianist-hands.js)+ 指法计划(fingering.js)
//   · 琴前专用聚光灯(紧凑阴影,手指影子落在键面上)、键盘盖漆面倒影
//   · 谱架换成横开本;看不到谱架的机位在画面上方显示跟随谱条
//   · 「音符落下」机位:音符从光幕上落到琴键(falling-notes.js)
//   · 其余跟拍机位,镜头随双手缓缓移动

import * as THREE from "three";
import { planPerformance } from "./fingering.js";
import { createPianistHands } from "./pianist-hands.js";
import { createFallingNotes } from "./falling-notes.js";
import { createLacquerReflection, MIRROR_LAYER } from "./reflection.js";

export const SKIN_TONES = [
  { id: "fair", label: "浅", hex: 0xdbb09a },
  { id: "medium", label: "中", hex: 0xc3906f },
  { id: "deep", label: "深", hex: 0x7d4f36 },
];

const FALL_SECONDS = 3.2; // 音符从光幕顶端落到琴键的时间
const LEAD_IN = 1.9; // 从头播放时先让音符落一会儿再出声(秒)

let planner = null, planId = 0;
const planning = new Map();
function planInWorker(notes, pedals) {
  if (planner === null) {
    planner = new Worker(new URL("./fingering-worker.js", import.meta.url), { type: "module" });
    planner.onmessage = ({ data }) => {
      const job = planning.get(data.id);
      planning.delete(data.id);
      if (data.error) job.reject(new Error(data.error));
      else job.resolve(data.plan);
    };
    planner.onerror = () => { // 不支持模块线程的旧浏览器:就在当前线程算
      planner = false;
      planning.forEach((job) => job.resolve(planPerformance(job.notes, job.pedals)));
      planning.clear();
    };
  }
  if (!planner) return Promise.resolve(planPerformance(notes, pedals));
  return new Promise((resolve, reject) => {
    planning.set(++planId, { resolve, reject, notes, pedals });
    planner.postMessage({ id: planId, notes, pedals });
  });
}

export function createImmersive({ stage, piano, paper }) {
  const { scene, hall } = stage;
  let active = false;
  let hands = null;
  let handsPromise = null;
  let handsVisible = true;
  let plan = null;
  let clock = () => ({ t: 0, rate: 1, state: "stopped" });
  let view = "home";
  let away = false; // 观众席视角:看不见演奏者的身体,手也一并收起
  let tone = SKIN_TONES[0].hex;
  let inset = 0, insetGoal = 0; // 画面左侧被赏析卡占去的比例

  // ---------- 琴前聚光灯 ----------
  // 从一开始就在场景里(亮度 0、不更新阴影),进入沉浸模式时才点亮,避免临时加灯触发整场着色器重编译
  const lamp = new THREE.SpotLight(0xfff0dd, 0, 5, 0.62, 0.8, 1.6);
  lamp.position.set(-0.98, 1.92, 0.1);
  lamp.target.position.set(0.02, 0.75, -0.06);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(2048, 2048);
  lamp.shadow.camera.near = 0.5;
  lamp.shadow.camera.far = 3;
  lamp.shadow.bias = -0.0002;
  lamp.shadow.normalBias = 0.0016;
  lamp.shadow.radius = 3;
  lamp.shadow.autoUpdate = false;
  piano.group.add(lamp, lamp.target);
  let lampGoal = 0;
  let focus = 0;

  const falling = createFallingNotes({ piano, renderer: stage.renderer });

  // ---------- 键盘盖倒影 ----------
  const mirror = createLacquerReflection({
    renderer: stage.renderer,
    scene,
    mesh: piano.fallboard,
    parent: piano.group,
    point: new THREE.Vector3(0, 0.8, -0.1688),
    normal: new THREE.Vector3(0, 0.34, 0.94).normalize(),
  });
  piano.keyMeshes.forEach((m) => m.layers.enable(MIRROR_LAYER));
  scene.traverse((o) => {
    if (o.isLight) o.layers.enable(MIRROR_LAYER);
  });
  const camLocal = new THREE.Vector3();
  let mirrorLevel = 0;
  stage.setPreRender((camera) => {
    // 镜头离键盘近才渲染倒影
    camLocal.copy(camera.position);
    piano.group.worldToLocal(camLocal);
    mirrorLevel = THREE.MathUtils.smoothstep(4.2 - camLocal.distanceTo(piano.fallboard.position), 0.6, 1.6);
    mirror.strength = mirrorLevel * 1.5;
    mirror.render(camera);
  });

  // ---------- 机位(钢琴局部坐标,随双手移动) ----------
  const W = (x, y, z) => piano.group.localToWorld(new THREE.Vector3(x, y, z));
  const center = () => (hands ? THREE.MathUtils.clamp(hands.center(), -0.42, 0.42) : 0);
  const spread = () => (hands ? hands.spread() : 0.46);
  const wide = (aspect) => THREE.MathUtils.clamp((1.7 - aspect) / 0.9, 0, 1); // 0 = 横屏 1 = 竖屏
  const views = {
    // 进门:谱纸正对着你,手停在琴键上
    home: {
      label: "谱纸", strip: false, hidden: true,
      rig(aspect) {
        const n = wide(aspect);
        return { pos: W(0, 1.31 + 0.12 * n, 0.52 + 0.42 * n), target: W(0, 0.985 - 0.02 * n, -0.33), fov: 50 + 12 * n };
      },
    },
    // 键盘横贯画面,上半边留给落下的音符。取景按这首曲子用到的音域定死,不跟手移动,光条才落得稳
    fall: {
      label: "音符落下", strip: false, noStrip: true,
      rig(aspect) {
        const n = wide(aspect), half = Math.tan(THREE.MathUtils.degToRad(20)), el = 1.2;
        const [a, b] = plan ? falling.range : [-0.6, 0.6];
        const span = THREE.MathUtils.clamp(b - a + 0.14, 1.04 - 0.3 * n, 1.27);
        const cx = THREE.MathUtils.clamp((a + b) / 2, -0.635 + span / 2, 0.635 - span / 2);
        const w = span / (1 - inset), h = w / aspect, d = h / (2 * half); // 画面在琴键处的宽、高,镜头距离
        const up = h * (0.02 + 0.19 * n), x = cx - (inset * w) / 2;
        falling.setLength(h * (0.66 + 0.16 * n), FALL_SECONDS, clock().rate);
        const ty = 0.746 + up * Math.cos(el), tz = -0.1535 - up * Math.sin(el);
        return { pos: W(x, ty + d * Math.sin(el), tz + d * Math.cos(el)), target: W(x, ty, tz), fov: 40 };
      },
    },
    pianist: {
      label: "演奏者视角", strip: false,
      rig(aspect) {
        const c = center(), n = wide(aspect);
        return { pos: W(c * (0.22 + 0.6 * n), 1.4 + 0.08 * n, 0.68 + 0.2 * n), target: W(c * (0.26 + 0.6 * n), 0.94, -0.22), fov: 49 + 13 * n };
      },
    },
    close: {
      label: "双手特写", strip: true,
      rig(aspect) {
        const c = center(), n = wide(aspect), k = THREE.MathUtils.clamp(spread() / 0.42, 0.85, 1.7) * (1 + 0.5 * n);
        return { pos: W(c * 0.96, 0.8 + 0.42 * k, -0.06 + 0.31 * k), target: W(c, 0.775, -0.06), fov: 38 };
      },
    },
    top: {
      label: "俯视键盘", strip: true,
      rig(aspect) {
        const c = center(), n = wide(aspect);
        return { pos: W(c * (0.35 + 0.5 * n), 1.86, 0.06), target: W(c * (0.35 + 0.5 * n), 0.74, -0.085), fov: 40 + 14 * n };
      },
    },
    side: {
      label: "琴侧低机位", strip: true,
      rig(aspect) {
        const r = hands ? THREE.MathUtils.clamp(hands.handX(1), -0.1, 0.42) : 0.2, n = wide(aspect);
        return { pos: W(r + 0.4 + 0.1 * n, 0.9, 0.07 + 0.06 * n), target: W(r - 0.14, 0.772, -0.035), fov: 34 + 10 * n };
      },
    },
    hall: {
      label: "观众席", strip: true,
      rig: (aspect) => ({ pos: new THREE.Vector3(3.3, 3.1, 1.6 + 3 * wide(aspect)), target: new THREE.Vector3(-0.1, 1.7, -4.9), fov: 40 + 14 * wide(aspect) }),
    },
  };

  // ---------- 双手 ----------
  function ensureHands() {
    if (!handsPromise) {
      handsPromise = createPianistHands({ tone })
        .then((h) => {
          hands = h;
          h.group.traverse((o) => {
            if (o.isMesh) o.layers.enable(MIRROR_LAYER);
          });
          piano.group.add(h.group);
          h.setPlan(plan);
          if (active && handsVisible && !away) h.setPresence(true);
          return h;
        })
        .catch((e) => {
          handsPromise = null; // 网络问题:下次进入时重试
          throw e;
        });
    }
    return handsPromise;
  }

  // ---------- 演奏时钟:音频时钟按块更新,插值成平滑的画面时间 ----------
  const leadIn = () => (active && view === "fall" ? LEAD_IN : 0);
  let songT = 0, lastState = "stopped";
  function tick(dt) {
    const target = active ? { hall: 1.6, fall: 0.5 }[view] || 4.6 : 0;
    inset += (insetGoal - inset) * (1 - Math.exp(-dt * 3));
    lampGoal = target;
    lamp.intensity += (lampGoal - lamp.intensity) * (1 - Math.exp(-dt * 2.2));
    if (lampGoal === 0 && lamp.intensity < 0.01) lamp.intensity = 0;
    lamp.shadow.autoUpdate = lamp.intensity > 0;
    // 沉浸模式里大厅主光收暗,只让琴前这盏灯塑造手的明暗
    focus += ((active && view !== "hall" ? (view === "fall" ? 1.3 : 1) : 0) - focus) * (1 - Math.exp(-dt * 2.2));
    hall.setFocus(focus);
    stage.bloom.strength = 0.5 - 0.28 * focus;
    const c = clock();
    if (c.state === "started") {
      const next = songT + dt * c.rate;
      const err = c.t - next;
      if (lastState !== "started" || Math.abs(err) > 0.12 * c.rate) {
        if (lastState === "stopped" || Math.abs(err) > 0.4) hands?.jump();
        if (Math.abs(err) > 0.4) falling.refresh();
        songT = c.t;
      } else songT = next + err * 0.12;
    } else {
      const rest = c.state === "paused" ? c.t : -leadIn() * c.rate; // 停着时,开头的音符悬在半空等着
      if (Math.abs(rest - songT) > 0.4) falling.refresh();
      songT = rest;
    }
    lastState = c.state;
    falling.update(dt, songT, { on: active && view === "fall", live: !plan });
    if (!hands || (!active && !hands.group.visible)) return piano.setKeyMotion(null);
    hands.setMode(plan && c.state !== "stopped" ? "plan" : "live");
    piano.setKeyMotion(hands.keyMotion(songT));
    hands.update(dt, songT);
  }

  return {
    get active() {
      return active;
    },
    get view() {
      return view;
    },
    get views() {
      return Object.fromEntries(Object.entries(views).filter(([, v]) => !v.hidden).map(([k, v]) => [k, v.label]));
    },
    // 谱纸四角在画面上的像素位置(左上、右上、右下、左下),把输入框贴到纸面上用
    paperCorners() {
      const { w, h } = paper.size;
      const c = stage.camera, el = stage.renderer.domElement;
      c.updateMatrixWorld();
      paper.group.updateWorldMatrix(true, false);
      return [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([sx, sy]) => {
        const p = paper.group.localToWorld(new THREE.Vector3((sx * w) / 2, (sy * h) / 2, 0.036)).project(c);
        return [((p.x + 1) / 2) * el.clientWidth, ((1 - p.y) / 2) * el.clientHeight];
      });
    },
    // 当前机位看不到谱架时,需要屏幕上方的谱条
    get wantsStrip() {
      return active && view !== "home" && !views[view].noStrip && (views[view].strip || stage.camera.aspect < 1); // 竖屏里谱架只露出一角
    },
    tick,
    /** 从头播放前留给音符下落的时间(秒) */
    leadIn,
    /** 画面左侧被界面遮住的比例,取景时让开 */
    setInset(v) {
      insetGoal = v;
    },
    setClock(fn) {
      clock = fn;
    },
    /** 算出双手计划(后台线程);player 也用它决定琴键何时按下、抬起 */
    plan: ({ notes, pedals }) => planInWorker(notes, pedals),
    /** 换上新乐谱;不带参数 = 撤下 */
    setScore(parsed = null, next = null) {
      plan = parsed ? next : null;
      falling.setNotes(plan ? parsed.notes : null, plan, parsed?.measures);
      if (hands) hands.setPlan(plan);
      return plan;
    },
    async enter({ cut = false } = {}) {
      active = true;
      paper.setFormat("landscape");
      piano.setGlowScale(0.3);
      stage.setCameraRig((aspect) => views[view].rig(aspect), { cut });
      const h = await ensureHands();
      if (active) h.setPresence(handsVisible && !away, cut);
    },
    exit() {
      if (!active) return;
      active = false;
      paper.setFormat("portrait");
      piano.setGlowScale(1);
      stage.setCameraRig(null);
      if (hands) hands.setPresence(false);
    },
    setView(name, opts) {
      if (!views[name]) return;
      view = name;
      away = name === "hall";
      if (hands && active) hands.setPresence(handsVisible && !away);
      if (active) stage.setCameraRig((aspect) => views[view].rig(aspect), opts);
    },
    setHandsVisible(on) {
      handsVisible = on;
      if (hands && active) hands.setPresence(on && !away);
    },
    setTone(hex) {
      tone = hex;
      if (hands) hands.setTone(hex);
    },
    press(m) {
      if (hands) hands.press(m);
      if (!plan) falling.press(m);
    },
    release(m) {
      if (hands) hands.release(m);
      falling.release(m);
    },
    releaseAll() {
      if (hands) hands.releaseAll();
      falling.releaseAll();
    },
    get hands() {
      return hands;
    },
  };
}
