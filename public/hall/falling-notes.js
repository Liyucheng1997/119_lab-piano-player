// 音符落下:琴键后方立起一面暗漆,接下来几秒的音符化作金箔光条顺着琴键的方向落下来。
//   · 远处是丝绒暗红,越近越亮,碰到红绒条的一刻变成金色;右手偏金、左手偏铜
//   · 触键处亮起灯花、扬起金粉,暖光顺着键面铺开,也照到手指上
//   · 自己弹的时候反过来:弹出的音从琴键升上去
// 音符全部放在实例化属性里,每帧只改几个 uniform,音符再多也不占 CPU。

import * as THREE from "three";
import { KEYBOARD, LOW_MIDI, HIGH_MIDI } from "./grand-piano.js";

const LINE_Z = -0.1535; // 琴键与键盘盖之间的红绒条 = 触键线
const TILT = 0.2; // 光幕向后仰起的角度(弧度)
const SPARKS = 5000;
const RIBBONS = 96; // 自由弹奏时同时可见的光条上限
const KEYS = HIGH_MIDI - LOW_MIDI + 1;

const PALETTE = `
  vec3 tint(float hand, float far) { // far:0 = 触键线 1 = 光幕尽头
    vec3 near = mix(vec3(.95, .27, .055), vec3(1., .46, .11), hand);
    vec3 mid  = mix(vec3(.50, .075, .034), vec3(.66, .20, .045), hand);
    vec3 deep = mix(vec3(.15, .018, .030), vec3(.20, .030, .022), hand);
    return far < .42 ? mix(near, mid, smoothstep(0., .42, far)) : mix(mid, deep, smoothstep(.42, 1., far));
  }`;

const quad = () => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};
const attr = (geo, name, array, size, usage) => {
  const a = new THREE.InstancedBufferAttribute(array, size);
  if (usage) a.setUsage(usage);
  geo.setAttribute(name, a);
  return a;
};

export function createFallingNotes({ piano, renderer }) {
  const root = new THREE.Group(); // 光幕坐标:x 与琴键一致,y 沿光幕往上,y = 0 是触键线
  root.position.set(0, KEYBOARD.topY + 0.006, LINE_Z);
  root.rotation.x = TILT - Math.PI / 2;
  root.visible = false;
  piano.group.add(root);

  const u = {
    uT: { value: 0 }, // 乐曲时间(原速秒)
    uV: { value: 0.15 }, // 米 / 乐曲秒
    uLen: { value: 0.5 },
    uShow: { value: 0 }, // 整面光幕
    uNotes: { value: 0 }, // 音符(跳转后重新浮现)
    uClock: { value: 0 },
    uPx: { value: 800 },
  };
  const material = (vertexShader, fragmentShader, { add = true, depthTest = false, uniforms = {} } = {}) =>
    new THREE.ShaderMaterial({
      vertexShader, fragmentShader, uniforms: { ...u, ...uniforms }, transparent: true, depthWrite: false, depthTest, side: THREE.DoubleSide,
      // 预乘混合:a = 0 是纯发光,a > 0 能遮住后面
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: add ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
    });
  const place = (mesh, order, parent = root) => {
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    parent.add(mesh);
    return mesh;
  };

  // ---------- 暗漆背景:贴近琴键处半透,露出键盘盖上的倒影 ----------
  {
    const g = new THREE.PlaneGeometry(9, 6);
    g.translate(0, 3, 0);
    place(new THREE.Mesh(g, material(
      `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      `uniform float uShow; varying vec2 vP;
       void main(){
         float edge = smoothstep(.62, .68, abs(vP.x)); // 键盘两侧从零淡入,不在琴身上切出一条硬边
         float a = mix(.74 * (1. - edge), 1., smoothstep(0., .1, vP.y)) * uShow;
         gl_FragColor = vec4(vec3(.0042, .0026, .0020) * a, a);
       }`, { add: false }
    )), 20);
  }

  // ---------- 小节线 ----------
  const barGeo = quad();
  attr(barGeo, "aAt", new Float32Array(1), 1);
  barGeo.instanceCount = 0;
  place(new THREE.Mesh(barGeo, material(
    `attribute float aAt; uniform float uT, uV, uLen; varying float vFar; varying vec2 vQ;
     void main(){
       float y = (aAt - uT) * uV; vFar = y / uLen; vQ = position.xy;
       gl_Position = (y < .002 || y > uLen) ? vec4(2., 2., 2., 1.) : projectionMatrix * modelViewMatrix * vec4(position.x * ${KEYBOARD.halfWidth.toFixed(4)}, y + position.y * .0007, 0., 1.);
     }`,
    `uniform float uNotes; varying float vFar; varying vec2 vQ;
     void main(){ gl_FragColor = vec4(vec3(.5, .34, .17) * .085 * (1. - vFar) * (1. - vQ.y * vQ.y) * smoothstep(1., .9, abs(vQ.x)) * uNotes, 0.); }`
  )), 21);

  // ---------- 光条 ----------
  const noteVertex = (span) => `
    attribute vec4 aNote; // x, 半宽, 起, 止
    attribute float aHand;
    uniform float uT, uV, uLen, uClock;
    varying vec2 vP, vHalf; varying float vY, vHand, vLit, vSeed;
    void main(){
      ${span}
      float len = max(.0055, y1 - y0 - min(.003, (y1 - y0) * .25));
      vHalf = vec2(aNote.y, len * .5);
      vP = position.xy * (vHalf + .013);
      vec2 c = vec2(aNote.x, y0 + len * .5);
      vY = c.y + vP.y; vHand = aHand; vSeed = fract(aNote.x * 91.7 + aNote.z * 3.1);
      gl_Position = (y0 + len < 0. || y0 > uLen * 1.05) ? vec4(2., 2., 2., 1.) : projectionMatrix * modelViewMatrix * vec4(c + vP, 0., 1.);
    }`;
  const noteFragment = `
    uniform float uLen, uNotes; varying vec2 vP, vHalf; varying float vY, vHand, vLit, vSeed;
    ${PALETTE}
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y); }
    void main(){
      if (vY < 0.) discard;
      float far = clamp(vY / uLen, 0., 1.);
      float r = min(.0034, min(vHalf.x, vHalf.y));
      vec2 q = abs(vP) - vHalf + r;
      float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
      float aa = fwidth(d);
      float core = 1. - smoothstep(-aa, aa, d);
      vec3 c = tint(vHand, far);
      float leaf = .9 + .2 * noise(vP * vec2(900., 260.) + vSeed * 70.);          // 金箔的细纹
      float rim = smoothstep(-.0017, -.0002, d);                                      // 边缘一线亮光
      float sheen = .86 + .14 * vP.x / vHalf.x;
      float contact = exp(-vY / .022) * vLit;                                         // 触键的一端烧得最亮
      vec3 body = c * leaf * sheen * (.92 + .3 * rim) * (1. + .85 * vLit) + vec3(2.6, 1.55, .62) * contact;
      float halo = exp(-max(d, 0.) / .0036) * (1. - core) * smoothstep(.013, .008, d);
      float fade = uNotes * smoothstep(1.03, .8, far);
      gl_FragColor = vec4((body * core + c * halo * (.2 + .5 * vLit + .16 * (1. - far))) * fade, core * fade);
    }`;
  const fallGeo = quad();
  attr(fallGeo, "aNote", new Float32Array(4), 4);
  attr(fallGeo, "aHand", new Float32Array(1), 1);
  fallGeo.instanceCount = 0;
  const falling = place(new THREE.Mesh(fallGeo, material(noteVertex(`
      float y0 = (aNote.z - uT) * uV, y1 = (aNote.w - uT) * uV;
      vLit = step(aNote.z, uT) * step(uT, aNote.w);`), noteFragment, { add: false })), 22);

  const riseGeo = quad();
  const riseNotes = new Float32Array(RIBBONS * 4).fill(-1e4), riseHands = new Float32Array(RIBBONS);
  const riseA = attr(riseGeo, "aNote", riseNotes, 4, THREE.DynamicDrawUsage), riseH = attr(riseGeo, "aHand", riseHands, 1, THREE.DynamicDrawUsage);
  riseGeo.instanceCount = RIBBONS;
  const rising = place(new THREE.Mesh(riseGeo, material(noteVertex(`
      float v = uLen / 3.4, y0 = max(0., (uClock - aNote.w) * v), y1 = (uClock - aNote.z) * v;
      vLit = step(uClock, aNote.w);`), noteFragment, { add: false, uniforms: { uNotes: u.uShow } })), 22);

  // ---------- 触键的灯花 + 铺在键面上的光 ----------
  const list = Array.from({ length: KEYS }, (_, i) => piano.keys.get(LOW_MIDI + i));
  const flare = new Float32Array(KEYS * 4); // x, 亮度, 触键闪光, 左右手
  list.forEach((k, i) => (flare[i * 4] = k.x));
  const flareGeo = quad();
  const flareA = attr(flareGeo, "aKey", flare, 4, THREE.DynamicDrawUsage);
  flareGeo.instanceCount = KEYS;
  place(new THREE.Mesh(flareGeo, material(
    `attribute vec4 aKey; varying vec2 vP; varying vec4 vKey;
     void main(){
       vKey = aKey; vP = position.xy * vec2(.2, .17) + vec2(0., .05);
       gl_Position = aKey.y + aKey.z < .004 ? vec4(2., 2., 2., 1.) : projectionMatrix * modelViewMatrix * vec4(vP.x + aKey.x, vP.y, .001, 1.);
     }`,
    `uniform float uClock, uShow; varying vec2 vP; varying vec4 vKey;
     ${PALETTE}
     void main(){
       vec3 c = tint(vKey.w, 0.);
       float r = length(vP * vec2(1., vP.y < 0. ? 2.6 : 1.)), up = smoothstep(-.012, .006, vP.y);
       float edge = smoothstep(.2, .1, abs(vP.x)) * smoothstep(.22, .12, vP.y);
       float a = atan(vP.x, max(vP.y, .0001)), s = vKey.x * 40.;
       float rays = pow(max(0., sin(a * 7. + s + uClock * .5) * sin(a * 11. - s * 1.7 - uClock * .33)), 2.) * exp(-r / .03) * up;
       float glow = exp(-r * r / .0011) * .34 + exp(-r / .042) * .15;
       float streak = exp(-abs(vP.y) / .0011) * exp(-abs(vP.x) / .032);
       float spot = exp(-dot(vP * vec2(.62, 1.7), vP * vec2(.62, 1.7)) / .000028);
       vec3 light = c * (glow * mix(.3, 1., up) + rays * .3) + mix(c, vec3(1., .8, .5), .5) * (streak * 1.1 + spot * 2.6);
       gl_FragColor = vec4(light * (vKey.y * .8 + vKey.z * 1.1) * edge * uShow, 0.);
     }`
  )), 24);

  const washGeo = quad();
  washGeo.setAttribute("aKey", flareA);
  washGeo.instanceCount = KEYS;
  const shape = new Float32Array(KEYS * 4); // 半宽, 高, 长, 黑键
  list.forEach((k, i) => shape.set(k.black ? [0.0046, KEYBOARD.blackRise + 0.0006, 0.09, 1] : [KEYBOARD.whiteWidth / 2 - 0.0006, 0.0006, 0.15, 0], i * 4));
  attr(washGeo, "aShape", shape, 4);
  const wash = place(new THREE.Mesh(washGeo, material(
    `attribute vec4 aKey, aShape; varying vec2 vP; varying vec4 vKey;
     void main(){
       vKey = aKey; vP = vec2(position.x, (position.y * .5 + .5) * aShape.z);
       vec3 p = vec3(aKey.x + position.x * aShape.x, ${KEYBOARD.topY} + aShape.y, ${LINE_Z} + vP.y);
       vKey.x = aShape.w;
       gl_Position = aKey.y < .004 ? vec4(2., 2., 2., 1.) : projectionMatrix * modelViewMatrix * vec4(p, 1.);
     }`,
    `uniform float uShow; varying vec2 vP; varying vec4 vKey;
     ${PALETTE}
     void main(){
       float l = exp(-vP.y / .036) * 2.3 + exp(-vP.y / .1) * .5;
       vec3 c = mix(tint(vKey.w, 0.), vec3(1., .72, .36), .25 * exp(-vP.y / .02));
       gl_FragColor = vec4(c * l * mix(1., .6, vKey.x) * smoothstep(1., .8, abs(vP.x)) * vKey.y * uShow, 0.);
     }`, { depthTest: true }
  )), 19, piano.group);
  wash.visible = false;

  // 两盏小灯跟着左右手正在弹的音走,照亮手指和邻近的琴键(一开始就在场景里,只改亮度,不触发重编译)
  const lights = [0xff8a3c, 0xffb45a].map((hex) => {
    const l = new THREE.PointLight(hex, 0, 0.6, 2);
    l.position.set(0, KEYBOARD.topY + 0.034, LINE_Z + 0.01);
    piano.group.add(l);
    return l;
  });

  // ---------- 金粉 ----------
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sparkGeo = new THREE.BufferGeometry();
  const spark = (size) => new THREE.BufferAttribute(new Float32Array(SPARKS * size), size).setUsage(THREE.DynamicDrawUsage);
  const sFrom = spark(4), sMove = spark(4); // x, y, 出生时刻, 寿命 | vx, vy, 大小, 左右手
  for (let i = 0; i < SPARKS; i++) sFrom.setW(i, 0.001).setZ(i, -1e3);
  sparkGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
  sparkGeo.setAttribute("aFrom", sFrom);
  sparkGeo.setAttribute("aMove", sMove);
  place(new THREE.Points(sparkGeo, material(
    `attribute vec4 aFrom, aMove; uniform float uClock, uPx; varying float vA, vHand, vHot;
     void main(){
       float t = uClock - aFrom.z, k = t / aFrom.w, seed = fract(aFrom.w * 917.3) * 6.283;
       vec2 p = aFrom.xy + aMove.xy * (1. - exp(-3.2 * t)) / 3.2;
       p.y += .014 * t;
       p.x += sin(t * 2.3 + seed) * .006 * t + sin(t * 5.1 + seed * 3.) * .0016 * t; // 热气托着,左右飘
       vA = smoothstep(1., .35, k) * (.62 + .38 * sin(t * (9. + seed) + seed * 5.)); // 金箔翻面时一闪一闪
       vHand = aMove.w; vHot = exp(-t * 3.);
       vec4 mv = modelViewMatrix * vec4(p, .002, 1.);
       gl_Position = (k < 0. || k > 1.) ? vec4(2., 2., 2., 1.) : projectionMatrix * mv;
       gl_PointSize = max(1.3, aMove.z * uPx * projectionMatrix[1][1] / -mv.z);
     }`,
    `uniform float uShow; varying float vA, vHand, vHot;
     ${PALETTE}
     void main(){
       float d = length(gl_PointCoord - .5) * 2.;
       vec3 c = mix(tint(vHand, .16), vec3(1.5, .95, .42), vHot);
       gl_FragColor = vec4(c * 1.7 * smoothstep(1., .25, d) * vA * uShow, 0.);
     }`
  )), 25);
  let next = 0, dirty = 0;
  function emit(k, hand, count, power) {
    const w = k.black ? 0.004 : 0.0075;
    for (let i = 0; i < count; i++) {
      const a = (Math.random() + Math.random() - 1) * 0.62, v = (0.05 + Math.random() ** 2 * 0.3) * power;
      sFrom.setXYZW(next, k.x + (Math.random() * 2 - 1) * w, 0.001, u.uClock.value - Math.random() * 0.016, 0.5 + Math.random() ** 2 * 1.7);
      sMove.setXYZW(next, Math.sin(a) * v, Math.cos(a) * v, 0.0008 + Math.random() ** 4 * 0.0018, hand);
      next = (next + 1) % SPARKS;
    }
    dirty += count;
  }

  // ---------- 乐谱 ----------
  let byKey = new Map(); // midi -> [{ start, hand }],用来判断正在响的音属于哪只手
  let range = [-KEYBOARD.halfWidth, KEYBOARD.halfWidth];
  function setNotes(notes, plan, measures = []) {
    byKey = new Map();
    const seen = new Map(); // 两个声部写了同一个音:只留长的那条
    (notes || []).forEach((n, i) => {
      if (!piano.keys.has(n.midi)) return;
      const start = plan ? plan.start[i] : n.start;
      const end = Math.max(start + 0.05, Math.min(n.start + n.duration, plan ? plan.release[i] : Infinity)); // 与琴键抬起的时刻一致
      const hand = plan && plan.handOf[i] >= 0 ? plan.handOf[i] : n.midi < 60 ? 0 : 1;
      const id = `${n.midi}|${Math.round(n.start * 100)}`, twin = seen.get(id);
      if (twin) twin.end = Math.max(twin.end, end);
      else seen.set(id, { midi: n.midi, start, end, hand });
    });
    const all = [...seen.values()];
    const data = new Float32Array(Math.max(1, all.length) * 4), side = new Float32Array(Math.max(1, all.length));
    let lo = Infinity, hi = -Infinity;
    all.forEach((n, i) => {
      const k = piano.keys.get(n.midi);
      data.set([k.x, k.black ? 0.0062 : 0.0098, n.start, n.end], i * 4);
      side[i] = n.hand;
      lo = Math.min(lo, k.x);
      hi = Math.max(hi, k.x);
      if (!byKey.has(n.midi)) byKey.set(n.midi, []);
      byKey.get(n.midi).push(n);
    });
    range = all.length ? [lo, hi] : [-KEYBOARD.halfWidth, KEYBOARD.halfWidth];
    fallGeo.dispose(); // 音符数变了,旧的显存缓冲要释放
    attr(fallGeo, "aNote", data, 4);
    attr(fallGeo, "aHand", side, 1);
    fallGeo.instanceCount = all.length;
    barGeo.dispose();
    attr(barGeo, "aAt", Float32Array.from(measures.length ? measures : [0]), 1);
    barGeo.instanceCount = measures.length;
    u.uNotes.value = 0;
  }
  const handAt = (midi, t) => {
    let best = null;
    for (const n of byKey.get(midi) || []) if (!best || Math.abs(n.start - t) < Math.abs(best.start - t)) best = n;
    return best ? best.hand : midi < 60 ? 0 : 1;
  };

  // ---------- 自由弹奏的光条 ----------
  const held = new Map(); // midi -> 光条下标
  let ribbon = 0;
  function letGo(midi) {
    const i = held.get(midi);
    if (i === undefined) return;
    held.delete(midi);
    riseNotes[i * 4 + 3] = u.uClock.value;
    riseA.needsUpdate = true;
  }

  const hits = new Int32Array(KEYS), flash = new Float32Array(KEYS);
  const size = new THREE.Vector2();
  let shown = false;

  return {
    setNotes,
    /** 这首曲子用到的横向范围(米),取景用 */
    get range() {
      return range;
    },
    /** 光幕可见长度(米)与走完全程的时间(秒,实际时间) */
    setLength(length, seconds, rate) {
      u.uLen.value = length;
      u.uV.value = length / (seconds * rate);
    },
    /** 跳转后音符重新浮现,不要生硬地闪到新位置 */
    refresh() {
      u.uNotes.value = 0;
    },
    press(midi) {
      const k = piano.keys.get(midi);
      if (!k || !shown || !rising.visible) return;
      letGo(midi);
      riseNotes.set([k.x, k.black ? 0.0062 : 0.0098, u.uClock.value, 1e6], ribbon * 4);
      riseHands[ribbon] = midi < 60 ? 0 : 1;
      riseA.needsUpdate = riseH.needsUpdate = true;
      held.set(midi, ribbon);
      ribbon = (ribbon + 1) % RIBBONS;
    },
    release: letGo,
    releaseAll: () => [...held.keys()].forEach(letGo),
    /** on:当前机位是否显示;live:自由弹奏(光条往上升)还是照谱(往下落) */
    update(dt, songT, { on, live }) {
      const show = u.uShow.value + ((on ? 1 : 0) - u.uShow.value) * (1 - Math.exp(-dt * (on ? 3 : 10)));
      u.uShow.value = show;
      const visible = on || show > 0.01;
      if (visible && !shown) list.forEach((k, i) => (hits[i] = k.hits)); // 刚切进来:之前弹过的不补放
      shown = root.visible = wash.visible = visible;
      if (!visible) {
        lights.forEach((l) => (l.intensity = 0));
        return;
      }
      u.uClock.value += dt;
      u.uT.value = songT;
      u.uNotes.value += (show - u.uNotes.value) * (1 - Math.exp(-dt * 5));
      u.uPx.value = renderer.getDrawingBufferSize(size).y / 2;
      falling.visible = !live;
      rising.visible = live;

      const sum = [0, 0], at = [0, 0];
      list.forEach((k, i) => {
        const o = i * 4;
        if (hits[i] !== k.hits) {
          hits[i] = k.hits;
          flare[o + 3] = live ? (k.midi < 60 ? 0 : 1) : handAt(k.midi, songT);
          if (piano.glowing) {
            flash[i] = 1;
            if (!calm) emit(k, flare[o + 3], 64, 1);
          }
        } else if (!calm && k.count > 0 && piano.glowing && Math.random() < dt * 40) emit(k, flare[o + 3], 1, 0.6); // 按住时继续冒几点
        flash[i] *= Math.exp(-dt * 7);
        flare[o + 1] = k.glow;
        flare[o + 2] = flash[i] < 0.003 ? 0 : flash[i];
        const h = flare[o + 3], w = k.glow + flash[i];
        sum[h] += w;
        at[h] += w * k.x;
      });
      flareA.needsUpdate = true;
      lights.forEach((l, h) => {
        if (sum[h] > 0.02) l.position.x += (at[h] / sum[h] - l.position.x) * (1 - Math.exp(-dt * 26));
        l.intensity = 0.012 * Math.min(1.8, sum[h]) * show;
      });
      if (dirty) {
        dirty = 0;
        sFrom.needsUpdate = sMove.needsUpdate = true;
      }
    },
  };
}
