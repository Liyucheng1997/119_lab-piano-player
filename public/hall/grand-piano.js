// 音乐会三角钢琴(按 2.74 m 九尺音乐会大琴的真实尺寸程序化建模)。
// 局部坐标:x = 演奏者右手方向,y = 向上,z = 指向演奏者;琴键前沿在 z = 0,琴尾在 z ≈ -2.74。
// 88 个琴键各自独立建模(A0..C8 = MIDI 21..108),每个键都有自己的支点、下沉动画和制音器。

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { spruceTexture, nameboardTexture, toTexture } from "./textures.js";

export const LOW_MIDI = 21;
export const HIGH_MIDI = 108;
const BLACK = new Set([1, 3, 6, 8, 10]);
export const isBlackMidi = (m) => BLACK.has(((m % 12) + 12) % 12);

// ---- 关键尺寸(米) ----
const WHITE_W = 0.02355; // 白键宽(含缝)
const WHITE_COUNT = 52;
const KB_HALF = (WHITE_W * WHITE_COUNT) / 2; // 键盘半宽 ≈ 0.612
const CASE_HALF = 0.785; // 琴身半宽(总宽 1.57)
const CASE_LEN = 2.58; // 琴身(不含键盘)深度
const RIM_FRONT = 0.16; // 琴身前沿 z = -0.16
const RIM_T = 0.05; // 侧板厚
const Y_FLOOR_CASE = 0.64; // 琴身底面
const Y_RIM_TOP = 1.0; // 侧板顶面
const Y_KEY_TOP = 0.74; // 白键表面
const Y_SOUNDBOARD = 0.79;
const Y_PLATE = 0.85;
const Y_STRING = 0.888;
const KEY_PIVOT_Z = -0.5; // 琴键杠杆支点(藏在琴身里)
const KEY_DIP = 0.0105; // 白键前沿按下深度 ≈ 10 mm
const LID_ANGLE = 0.6; // 大盖撑开角度(约 34°)
const LID_FRONT = 0.4; // 大盖前沿(前翻盖折到大盖上之后,让出谱架的位置)
const ARM_Z = 0.016; // 琴臂前沿
const BLACK_FRONT_Z = -0.052;
const BLACK_RISE = 0.0118; // 黑键高出白键的高度

// 键盘几何(局部坐标,米),给双手动画用
export const KEYBOARD = { topY: Y_KEY_TOP, dip: KEY_DIP, blackRise: BLACK_RISE, blackFrontZ: BLACK_FRONT_Z, whiteWidth: WHITE_W, halfWidth: KB_HALF };

// 形状坐标 (u, v):u = x,v = 从琴身前沿往后的深度。转到局部坐标。
const toLocal = (u, v, y = 0) => new THREE.Vector3(u, y, -(RIM_FRONT + v));

// 琴身外轮廓:平直的低音侧 + S 形弯曲的高音侧 + 圆润琴尾
function outlinePath() {
  const p = new THREE.Path();
  p.moveTo(CASE_HALF, 0);
  p.lineTo(CASE_HALF, 0.42);
  p.bezierCurveTo(CASE_HALF, 1.0, 0.31, 1.12, 0.16, 1.86);
  p.bezierCurveTo(0.02, 2.44, -0.34, CASE_LEN + 0.02, -0.6, CASE_LEN);
  p.quadraticCurveTo(-CASE_HALF, CASE_LEN - 0.02, -CASE_HALF, CASE_LEN - 0.24);
  p.lineTo(-CASE_HALF, 0);
  return p;
}

// 沿折线计算外法线(折线从右前角出发绕到左前角,内部在行进方向左侧)
function polyNormals(pts) {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    return new THREE.Vector2(dy / len, -dx / len);
  });
}

function dedupe(pts) {
  const out = [];
  pts.forEach((p) => {
    if (!out.length || out[out.length - 1].distanceTo(p) > 1e-4) out.push(p);
  });
  return out;
}

// 用外/内两条折线拉出带厚度的侧板(外墙、内墙、顶面、底面、两端封口),法线手工给定以保证漆面反射平滑
function buildRimGeometry(outer, inner, normals) {
  const pos = [], nor = [], uv = [], idx = [];
  let base = 0;
  const pushStrip = (ptsA, yA, ptsB, yB, nFn, uScale) => {
    let dist = 0;
    for (let i = 0; i < ptsA.length; i++) {
      if (i > 0) dist += ptsA[i].distanceTo(ptsA[i - 1]);
      const a = toLocal(ptsA[i].x, ptsA[i].y, yA);
      const b = toLocal(ptsB[i].x, ptsB[i].y, yB);
      const n = nFn(i);
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      nor.push(n.x, n.y, n.z, n.x, n.y, n.z);
      uv.push(dist * uScale, 0, dist * uScale, 1);
    }
    for (let i = 0; i < ptsA.length - 1; i++) {
      const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, c, b, b, c, d);
    }
    base += ptsA.length * 2;
  };
  const out3 = (i) => new THREE.Vector3(normals[i].x, 0, -normals[i].y);
  const in3 = (i) => out3(i).negate();
  const up = () => new THREE.Vector3(0, 1, 0);
  const down = () => new THREE.Vector3(0, -1, 0);
  // 外墙:底 → 顶
  pushStrip(outer, Y_FLOOR_CASE, outer, Y_RIM_TOP, out3, 1);
  // 内墙:顶 → 底(反向绕序)
  pushStrip(inner, Y_RIM_TOP, inner, Y_SOUNDBOARD - 0.02, in3, 1);
  // 顶面:外 → 内
  pushStrip(outer, Y_RIM_TOP, inner, Y_RIM_TOP, up, 1);
  // 底面:内 → 外
  pushStrip(inner, Y_FLOOR_CASE, outer, Y_FLOOR_CASE, down, 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function cylinderBetween(a, b, radius, material, radialSegments = 10) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, len, radialSegments);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

// 琴凳皮面:一排排菱形拉扣,扣子处下陷
function tuftedSeat(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d, 96, 10, 56);
  const p = g.attributes.position;
  const R = 0.03;
  const q = new THREE.Vector3(), core = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    q.fromBufferAttribute(p, i);
    core.set(
      THREE.MathUtils.clamp(q.x, -w / 2 + R, w / 2 - R),
      THREE.MathUtils.clamp(q.y, -h / 2 + R, h / 2 - R),
      THREE.MathUtils.clamp(q.z, -d / 2 + R, d / 2 - R)
    );
    q.sub(core);
    if (q.lengthSq() > 0) q.setLength(R);
    q.add(core);
    p.setXYZ(i, q.x, q.y, q.z);
  }
  const px = w / 7, pz = d / 4;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y < h * 0.2) continue;
    const u = p.getX(i) / px, v = p.getZ(i) / pz;
    const ridge = Math.abs(Math.sin(Math.PI * (u + v))) * Math.abs(Math.sin(Math.PI * (u - v)));
    const edge = Math.min(1, (w / 2 - Math.abs(p.getX(i))) / 0.05, (d / 2 - Math.abs(p.getZ(i))) / 0.05);
    p.setY(i, y - (1 - Math.pow(ridge, 0.45)) * 0.011 * Math.max(0, edge));
  }
  g.computeVertexNormals();
  return g;
}

export function createGrandPiano({ renderer } = {}) {
  const group = new THREE.Group();
  group.name = "ConcertGrand";
  const maxAniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 8;

  // ---------- 材质 ----------
  const lacquer = new THREE.MeshPhysicalMaterial({
    color: 0x040404,
    roughness: 0.16,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    reflectivity: 0.6,
  });
  const lacquerInner = lacquer.clone();
  lacquerInner.roughness = 0.2;
  const brass = new THREE.MeshStandardMaterial({ color: 0xd8b25a, metalness: 1.0, roughness: 0.22 });
  const plateGold = new THREE.MeshPhysicalMaterial({
    color: 0xb88a3c, metalness: 0.75, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.25,
  });
  const steel = new THREE.MeshStandardMaterial({ color: 0xd7d9dc, metalness: 1.0, roughness: 0.3 });
  const copper = new THREE.MeshStandardMaterial({ color: 0xc27a43, metalness: 1.0, roughness: 0.4 });
  const felt = new THREE.MeshStandardMaterial({ color: 0x1d1a1a, roughness: 0.95 });
  const feltRed = new THREE.MeshStandardMaterial({ color: 0x7a1420, roughness: 0.95 });
  const damperWood = new THREE.MeshStandardMaterial({ color: 0x5b3b22, roughness: 0.55 });
  const leather = new THREE.MeshStandardMaterial({ color: 0x141010, roughness: 0.5, metalness: 0.0 });

  const spruceTex = toTexture(spruceTexture(), { repeat: [1.2, 1.2], anisotropy: maxAniso });
  const soundboardMat = new THREE.MeshStandardMaterial({ map: spruceTex, roughness: 0.55 });

  // ---------- 琴身轮廓 ----------
  const outerPts = dedupe(outlinePath().getSpacedPoints(260));
  const normals = polyNormals(outerPts);
  const innerPts = outerPts.map((p, i) => p.clone().addScaledVector(normals[i], -RIM_T));
  // 内轮廓的前端两点要回到 v=0,与前沿对齐
  innerPts[0].y = 0;
  innerPts[innerPts.length - 1].y = 0;

  const rim = new THREE.Mesh(buildRimGeometry(outerPts, innerPts, normals), lacquer);
  rim.castShadow = true;
  rim.receiveShadow = true;
  group.add(rim);
  // 琴臂:侧板向键盘前沿延伸,顶面以 S 形弧线落下来
  {
    const arm = new THREE.Shape(); // (x = 向前的 z, y = 高度)
    const back = -RIM_FRONT - 0.006;
    arm.moveTo(back, Y_FLOOR_CASE);
    arm.lineTo(ARM_Z - 0.006, Y_FLOOR_CASE);
    arm.quadraticCurveTo(ARM_Z, Y_FLOOR_CASE, ARM_Z, Y_FLOOR_CASE + 0.008);
    arm.lineTo(ARM_Z, 0.79);
    arm.bezierCurveTo(ARM_Z, 0.826, -0.012, 0.834, -0.034, 0.846);
    arm.bezierCurveTo(-0.075, 0.872, -0.062, Y_RIM_TOP - 0.004, -0.128, Y_RIM_TOP);
    arm.lineTo(back, Y_RIM_TOP);
    arm.closePath();
    const g = new THREE.ExtrudeGeometry(arm, {
      depth: RIM_T - 0.008, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelOffset: -0.004, bevelSegments: 4, curveSegments: 28,
    });
    g.translate(0, 0, -(RIM_T - 0.008) / 2);
    g.rotateY(-Math.PI / 2); // 形状的 x 轴 → 世界 z 轴
    [-1, 1].forEach((side) => {
      const m = new THREE.Mesh(g, lacquer);
      m.position.x = side * (CASE_HALF - RIM_T / 2);
      m.castShadow = true;
      group.add(m);
    });
  }

  // 侧板顶部的一圈细金线(高级感细节)
  {
    const linePts = outerPts.map((p, i) => {
      const q = p.clone().addScaledVector(normals[i], 0.0015);
      return toLocal(q.x, q.y, Y_RIM_TOP - 0.035);
    });
    const curve = new THREE.CatmullRomCurve3(linePts);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 400, 0.0016, 6, false), brass);
    group.add(tube);
  }

  // 琴身底板
  {
    const shape = new THREE.Shape(outerPts);
    const g = new THREE.ShapeGeometry(shape, 1);
    g.rotateX(Math.PI / 2); // 法线朝下
    g.translate(0, Y_FLOOR_CASE, -RIM_FRONT);
    // rotateX(+90°) 把 (u, v) 映射到 (u, 0, v),需要把 v 翻到 -z
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, -RIM_FRONT - (pos.getZ(i) + RIM_FRONT));
    const bottom = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.55, side: THREE.DoubleSide }));
    group.add(bottom);
  }

  // 云杉音板
  const innerClosed = innerPts.slice();
  {
    const shape = new THREE.Shape(innerClosed.map((p) => new THREE.Vector2(p.x, Math.max(p.y, 0.2))));
    const g = new THREE.ShapeGeometry(shape, 1);
    g.rotateX(-Math.PI / 2);
    g.translate(0, Y_SOUNDBOARD, -RIM_FRONT);
    const board = new THREE.Mesh(g, soundboardMat);
    board.receiveShadow = true;
    group.add(board);
    // 音板肋木(从音板下面透出来的斜向梁,简化为音板上的细棱)
    // 琴码:弯曲的长木条,弦从这里经过
  }

  // ---------- 铸铁骨架(金色) ----------
  const plateInset = innerPts.map((p, i) => p.clone().addScaledVector(normals[i], -0.02));
  // 前缘收在键盘盖横档后面
  plateInset.forEach((p) => (p.y = Math.max(p.y, 0.062)));
  {
    const shape = new THREE.Shape(plateInset);
    const holes = [
      [-0.5, 0.78, 0.1, 0.22],
      [-0.2, 0.82, 0.1, 0.24],
      [0.13, 0.74, 0.1, 0.19],
      [-0.47, 1.52, 0.12, 0.3],
      [-0.15, 1.58, 0.085, 0.24],
      [-0.42, 2.12, 0.11, 0.17],
    ];
    holes.forEach(([cx, cy, rx, ry]) => {
      const h = new THREE.Path();
      h.absellipse(cx, cy, rx, ry, 0, Math.PI * 2, true);
      shape.holes.push(h);
    });
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: 0.022, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2, curveSegments: 40,
    });
    g.rotateX(-Math.PI / 2);
    g.translate(0, Y_PLATE, -RIM_FRONT);
    const plate = new THREE.Mesh(g, plateGold);
    plate.castShadow = true;
    plate.receiveShadow = true;
    group.add(plate);

    // 骨架上的装饰圆螺栓
    const boltGeo = new THREE.SphereGeometry(0.009, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    const boltPos = [[-0.62, 0.45], [-0.05, 0.42], [0.42, 0.45], [-0.62, 1.2], [-0.3, 1.2], [0.05, 1.18], [-0.62, 1.95], [-0.25, 1.95], [-0.62, 2.35]];
    boltPos.forEach(([u, v]) => {
      const b = new THREE.Mesh(boltGeo, brass);
      b.position.copy(toLocal(u, v, Y_PLATE + 0.028));
      group.add(b);
    });
  }

  // ---------- 琴弦、弦轴、琴码 ----------
  // 交叉弦列:低音弦从左前方斜向右后方,架在向左后方展开的中音弦上面(与真琴一致)
  const BASS_NOTES = 20;
  const V_AGRAFFE = 0.2; // 弦枕(发声弦长的起点)
  const breakGap = (k) => (k >= 64 ? 0.024 : k >= 42 ? 0.012 : 0); // 铸铁梁占掉的空隙
  const stringLine = (k) => {
    if (k < BASS_NOTES) return { x: -0.655 + (k / 19) * 0.262, slope: 0.17 - (k / 19) * 0.03, y: Y_STRING + 0.013 };
    return { x: -0.345 + (k - BASS_NOTES) * 0.01385 + breakGap(k), slope: -0.17 * Math.max(0, 1 - (k - BASS_NOTES) / 50), y: Y_STRING };
  };
  const stringX = (k, v) => {
    const l = stringLine(k);
    return l.x + l.slope * (v - V_AGRAFFE);
  };
  const stringEnd = (() => {
    const cache = [];
    return (k) => {
      if (cache[k] === undefined) {
        let v = V_AGRAFFE + 0.06;
        while (v < CASE_LEN && pointInPoly(stringX(k, v), v + 0.05, plateInset) && pointInPoly(stringX(k, v) + 0.02, v, plateInset) && pointInPoly(stringX(k, v) - 0.02, v, plateInset)) v += 0.01;
        cache[k] = v - 0.03 - (k < BASS_NOTES ? 0.05 : 0);
      }
      return cache[k];
    };
  })();
  const stringCount = (k) => (k < 8 ? 1 : k < 28 ? 2 : 3);
  {
    const segments = []; // { a, b, wound, r }
    const pins = [];
    const hitches = [];
    for (let k = 0; k < 88; k++) {
      const n = stringCount(k);
      const { y } = stringLine(k);
      const vEnd = stringEnd(k);
      const wound = k < 30;
      const r = wound ? 0.0017 - k * 0.000025 : 0.0006;
      for (let s = 0; s < n; s++) {
        const off = (s - (n - 1) / 2) * 0.0036;
        const vPin = 0.084 + s * 0.022 + (k % 2) * 0.011;
        const pin = toLocal(stringLine(k).x + off * 1.25, vPin, Y_PLATE + 0.033);
        const front = toLocal(stringX(k, V_AGRAFFE) + off, V_AGRAFFE, y);
        const tail = toLocal(stringX(k, vEnd) + off, vEnd, y - 0.001);
        segments.push({ a: pin, b: front, wound: false, r: 0.0006 }, { a: front, b: tail, wound, r });
        pins.push(pin);
        hitches.push(tail);
      }
    }
    const unit = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), yAxis = new THREE.Vector3(0, 1, 0);
    const makeStrings = (list, mat) => {
      const im = new THREE.InstancedMesh(unit, mat, list.length);
      list.forEach((s, i) => {
        const dir = new THREE.Vector3().subVectors(s.b, s.a);
        const len = dir.length();
        q.setFromUnitVectors(yAxis, dir.normalize());
        m.compose(new THREE.Vector3().addVectors(s.a, s.b).multiplyScalar(0.5), q, sc.set(s.r, len, s.r));
        im.setMatrixAt(i, m);
      });
      return im;
    };
    group.add(makeStrings(segments.filter((s) => s.wound), copper), makeStrings(segments.filter((s) => !s.wound), steel));

    // 弦轴:钉身 + 顶端方头 + 缠在根部的几圈弦
    const pinBody = mergeGeometries([
      new THREE.CylinderGeometry(0.003, 0.003, 0.02, 10).toNonIndexed(),
      new THREE.CylinderGeometry(0.0021, 0.0025, 0.008, 4).toNonIndexed().translate(0, 0.014, 0),
      new THREE.CylinderGeometry(0.0038, 0.0038, 0.005, 10).toNonIndexed().translate(0, -0.004, 0),
    ]);
    const pinMesh = new THREE.InstancedMesh(pinBody, steel, pins.length);
    pins.forEach((p, i) => pinMesh.setMatrixAt(i, m.makeTranslation(p.x, p.y + 0.004, p.z - 0.003)));
    pinMesh.castShadow = true;
    group.add(pinMesh);
    // 挂弦钉
    const hitchMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.016, 8), steel, hitches.length);
    hitches.forEach((p, i) => hitchMesh.setMatrixAt(i, m.makeTranslation(p.x, p.y - 0.002, p.z)));
    group.add(hitchMesh);

    // 弦枕铜条 + 弦下红呢
    const bar = (k0, k1, v, y, radius, mat) => {
      const a = toLocal(stringLine(k0).x - 0.01, v, y), b = toLocal(stringLine(k1).x + 0.01, v, y);
      group.add(cylinderBetween(a, b, radius, mat, 12));
    };
    bar(0, 19, V_AGRAFFE, Y_STRING + 0.007, 0.0055, brass);
    bar(20, 41, V_AGRAFFE, Y_STRING - 0.006, 0.0055, brass);
    bar(42, 63, V_AGRAFFE, Y_STRING - 0.006, 0.0055, brass);
    bar(64, 87, V_AGRAFFE, Y_STRING - 0.006, 0.0055, brass);
    const cloth = new THREE.Mesh(new RoundedBoxGeometry(1.31, 0.005, 0.022, 2, 0.002), feltRed);
    cloth.position.copy(toLocal(-0.02, 0.168, Y_PLATE + 0.0305));
    group.add(cloth);

    // 琴码 + 尾端止音呢
    const along = (k0, k1, step, back, y) => {
      const pts = [];
      for (let k = k0; k <= k1; k += step) pts.push(toLocal(stringX(k, stringEnd(k) - back), stringEnd(k) - back, y));
      return new THREE.CatmullRomCurve3(pts);
    };
    const bridgeMat = new THREE.MeshStandardMaterial({ color: 0x7a4c24, roughness: 0.5 });
    const tube = (curve, r, mat) => group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 160, r, 8, false), mat));
    tube(along(20, 87, 3, 0.12, Y_STRING - 0.0085), 0.0085, bridgeMat);
    tube(along(0, 19, 3, 0.14, Y_STRING + 0.0035), 0.0085, bridgeMat);
    tube(along(20, 87, 3, 0.035, Y_STRING - 0.003), 0.0045, feltRed);
    tube(along(0, 19, 3, 0.04, Y_STRING + 0.009), 0.0045, feltRed);

    // 铸铁梁:从弦轴板跨过弦列
    [[41.5, 1.28], [63.5, 0]].forEach(([k, vMax]) => {
      const lo = Math.floor(k);
      const xAt = (v) => (stringX(lo, v) + stringX(lo + 1, v)) / 2;
      const v1 = vMax || stringEnd(lo) + 0.02;
      const a = toLocal(xAt(0.175), 0.175, Y_STRING + 0.014), b = toLocal(xAt(v1), v1, Y_STRING + 0.014);
      const beam = new THREE.Mesh(new RoundedBoxGeometry(0.0125, 0.03, a.distanceTo(b), 3, 0.0045), plateGold);
      beam.position.addVectors(a, b).multiplyScalar(0.5);
      beam.lookAt(b);
      beam.castShadow = true;
      group.add(beam);
      [a, b].forEach((p) => {
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.013, 0.036, 18), plateGold);
        foot.position.set(p.x, Y_STRING - 0.002, p.z);
        group.add(foot);
      });
    });
  }

  // ---------- 制音器(每个键一个,按键或踩延音踏板时抬起) ----------
  const DAMPER_COUNT = 69; // A0..F6 有制音器,最高的一段没有(与真琴一致)
  const damperHead = new THREE.MeshPhysicalMaterial({ color: 0x0b0908, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.15 });
  const damperWoodGeo = mergeGeometries([
    new RoundedBoxGeometry(0.0098, 0.024, 0.052, 2, 0.002),
    new THREE.CylinderGeometry(0.0011, 0.0011, 0.05, 6).toNonIndexed().translate(0, -0.02, 0.018),
  ]);
  const damperFeltGeo = new RoundedBoxGeometry(0.0102, 0.009, 0.05, 1, 0.0015);
  const dampersWood = new THREE.InstancedMesh(damperWoodGeo, damperHead, DAMPER_COUNT);
  const dampersFelt = new THREE.InstancedMesh(damperFeltGeo, new THREE.MeshStandardMaterial({ color: 0xcfc4ae, roughness: 0.95 }), DAMPER_COUNT);
  dampersWood.castShadow = true;
  const damperBase = [];
  for (let k = 0; k < DAMPER_COUNT; k++) damperBase.push(toLocal(stringX(k, 0.285), 0.285, stringLine(k).y));
  group.add(dampersWood, dampersFelt);

  // ---------- 键盘区:键床、键口挡板、键块、键盘盖 ----------
  {
    const keybed = new THREE.Mesh(new THREE.BoxGeometry((CASE_HALF - RIM_T) * 2, 0.06, RIM_FRONT + 0.012), lacquer);
    keybed.position.set(0, Y_FLOOR_CASE + 0.03, -(RIM_FRONT - 0.012) / 2);
    keybed.castShadow = true;
    group.add(keybed);

    const keyslip = new THREE.Mesh(new RoundedBoxGeometry(KB_HALF * 2 + 0.004, 0.034, 0.014, 2, 0.003), lacquer);
    keyslip.position.set(0, 0.696, 0.007);
    group.add(keyslip);

    // 两端键块:夹在琴臂和最边上的琴键之间,只比白键略高
    const blockW = CASE_HALF - RIM_T - KB_HALF - 0.003;
    [-1, 1].forEach((side) => {
      const cheek = new THREE.Mesh(new RoundedBoxGeometry(blockW, 0.132, RIM_FRONT + 0.012, 5, 0.007), lacquer);
      cheek.position.set(side * (KB_HALF + 0.002 + blockW / 2), Y_KEY_TOP + 0.02 - 0.066, -(RIM_FRONT - 0.012) / 2);
      cheek.castShadow = true;
      cheek.receiveShadow = true;
      group.add(cheek);
    });

    // 键盘后方的红呢条
    const feltStrip = new THREE.Mesh(new RoundedBoxGeometry(KB_HALF * 2, 0.012, 0.008, 2, 0.003), feltRed);
    feltStrip.position.set(0, Y_KEY_TOP + 0.003, -0.1535);
    group.add(feltStrip);
  }

  // 翻开的键盘盖:一整块向后微倾的漆面弧板,中央烫金铭牌;漆面里能映出琴键和双手(reflection.js)
  const fallboardW = (CASE_HALF - RIM_T) * 2 - 0.004;
  const fallboardMat = lacquer.clone();
  const fallboard = (() => {
    const prof = new THREE.CatmullRomCurve3(
      [[-0.1565, 0.742], [-0.1585, 0.762], [-0.1655, 0.79], [-0.176, 0.82], [-0.186, 0.842], [-0.194, 0.852], [-0.204, 0.854], [-0.212, 0.847], [-0.214, 0.82], [-0.214, 0.78]]
        .map(([z, y]) => new THREE.Vector3(0, y, z)),
      false, "catmullrom", 0.5
    );
    const N = 64;
    const pts = prof.getSpacedPoints(N);
    const pos = [], nor = [], uv = [], idx = [];
    const len = prof.getLength();
    pts.forEach((p, i) => {
      const t = prof.getTangentAt(i / N);
      const n = new THREE.Vector3(0, -t.z, t.y).normalize(); // 切线转 90° → 朝向演奏者
      [-1, 1].forEach((side) => {
        pos.push((side * fallboardW) / 2, p.y, p.z);
        nor.push(0, n.y, n.z);
        // 铭牌贴图:1.224 m × 0.056 m,放在板面中段;其余部分取贴图边缘的纯黑
        const d = (i / N) * len;
        uv.push(0.5 + (side * fallboardW) / 2 / 0.98, (d - 0.034) / 0.046);
      });
      if (i < N) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const nbTex = toTexture(nameboardTexture(), { anisotropy: maxAniso });
    nbTex.wrapS = nbTex.wrapT = THREE.ClampToEdgeWrapping;
    fallboardMat.color.set(0xffffff);
    fallboardMat.map = nbTex;
    fallboardMat.side = THREE.DoubleSide;
    const mesh = new THREE.Mesh(g, fallboardMat);
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  })();
  {
    // 键盘盖后面的横档:盖住弦轴板前缘,左右顶到侧板
    const stretcher = new THREE.Mesh(new RoundedBoxGeometry(fallboardW + 0.004, 0.13, 0.03, 4, 0.008), lacquerInner);
    stretcher.position.set(0, 0.832, -0.2125);
    stretcher.receiveShadow = true;
    group.add(stretcher);
  }

  // ---------- 88 个琴键 ----------
  const keys = new Map(); // midi -> key 对象
  const keyMeshes = [];
  const ivory = new THREE.MeshPhysicalMaterial({
    color: 0xefeade, roughness: 0.34, clearcoat: 0.45, clearcoatRoughness: 0.18,
  });
  const ebony = new THREE.MeshPhysicalMaterial({ color: 0x0c0b0b, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.35 });
  const glowColor = new THREE.Color(0xffa62e);

  // 白键:前宽后窄,给黑键让出缺口;键面是一片前沿微微探出的薄片,下面是木质键身
  const BLACK_HALF = 0.0064;
  const whiteKeyCache = new Map();
  function whiteKeyGeometry(cutL, cutR) {
    const id = cutL.toFixed(4) + "|" + cutR.toFixed(4);
    if (whiteKeyCache.has(id)) return whiteKeyCache.get(id);
    const half = (WHITE_W - 0.0009) / 2;
    const head = -BLACK_FRONT_Z - 0.0015;
    const back = 0.2;
    const outline = (inset, front) => {
      const l = -half + inset, r = half - inset, rr = 0.0016;
      const sh = new THREE.Shape();
      sh.moveTo(l, front + rr);
      sh.quadraticCurveTo(l, front, l + rr, front);
      sh.lineTo(r - rr, front);
      sh.quadraticCurveTo(r, front, r, front + rr);
      sh.lineTo(r, head);
      if (cutR > 0) sh.lineTo(r - cutR, head);
      sh.lineTo(r - cutR, back);
      sh.lineTo(l + cutL, back);
      if (cutL > 0) {
        sh.lineTo(l + cutL, head);
        sh.lineTo(l, head);
      }
      sh.closePath();
      return sh;
    };
    const top = new THREE.ExtrudeGeometry(outline(0, 0), { depth: 0.0012, bevelEnabled: true, bevelThickness: 0.0009, bevelSize: 0.0009, bevelOffset: -0.0009, bevelSegments: 4, curveSegments: 6 });
    top.rotateX(-Math.PI / 2);
    top.translate(0, 0.02 - 0.0021, 0);
    const body = new THREE.ExtrudeGeometry(outline(0.0003, 0.0014), { depth: 0.0185, bevelEnabled: false, curveSegments: 4 });
    body.rotateX(-Math.PI / 2);
    body.translate(0, -0.0015, 0);
    const g = mergeGeometries([top, body]);
    whiteKeyCache.set(id, g);
    return g;
  }
  // 黑键:梯形截面 + 圆角顶面,前端是斜面
  const blackKeyGeo = (() => {
    const h = 0.0235, wb = BLACK_HALF, wt = 0.0049, r = 0.0016, len = 0.1;
    const sh = new THREE.Shape();
    sh.moveTo(-wb, 0);
    sh.lineTo(wb, 0);
    sh.lineTo(wt + 0.0002, h - r);
    sh.quadraticCurveTo(wt, h, wt - r, h);
    sh.lineTo(-wt + r, h);
    sh.quadraticCurveTo(-wt, h, -wt - 0.0002, h - r);
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: len, bevelEnabled: true, bevelThickness: 0.0016, bevelSize: 0.0012, bevelOffset: -0.0012, bevelSegments: 4, curveSegments: 6 });
    g.translate(0, 0, -len);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getZ(i) > -len / 2) p.setZ(i, p.getZ(i) - 0.0016 - Math.max(0, (p.getY(i) - 0.008) / h) * 0.0095);
    g.computeVertexNormals();
    return g;
  })();
  const BLACK_SHIFT = { 1: -0.1, 3: 0.1, 6: -0.13, 8: 0, 10: 0.13 };

  let whiteIdx = 0;
  const whiteIndexOf = {};
  for (let m = LOW_MIDI; m <= HIGH_MIDI; m++) {
    if (!isBlackMidi(m)) whiteIndexOf[m] = whiteIdx++;
  }
  const blackX = (m) => -KB_HALF + (whiteIndexOf[m - 1] + 1) * WHITE_W + (BLACK_SHIFT[m % 12] || 0) * WHITE_W;
  for (let m = LOW_MIDI; m <= HIGH_MIDI; m++) {
    const black = isBlackMidi(m);
    const pivot = new THREE.Group();
    pivot.position.set(0, Y_KEY_TOP - 0.02, KEY_PIVOT_Z);
    const mat = (black ? ebony : ivory).clone();
    mat.emissive = glowColor.clone();
    mat.emissiveIntensity = 0;
    let mesh, x;
    if (!black) {
      x = -KB_HALF + (whiteIndexOf[m] + 0.5) * WHITE_W;
      const clearance = BLACK_HALF + 0.0008;
      const cutL = m > LOW_MIDI && isBlackMidi(m - 1) ? clearance + blackX(m - 1) - (x - WHITE_W / 2) : 0;
      const cutR = m < HIGH_MIDI && isBlackMidi(m + 1) ? x + WHITE_W / 2 - (blackX(m + 1) - clearance) : 0;
      mesh = new THREE.Mesh(whiteKeyGeometry(cutL, cutR), mat);
      mesh.position.set(x, 0, -KEY_PIVOT_Z);
      // 每片键皮的色泽有极细微的差别
      mat.color.offsetHSL(0, 0, (((m * 7919) % 13) / 13 - 0.5) * 0.022);
    } else {
      x = blackX(m);
      mesh = new THREE.Mesh(blackKeyGeo, mat);
      mesh.position.set(x, 0.02 + BLACK_RISE - 0.0235, BLACK_FRONT_Z - KEY_PIVOT_Z);
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.midi = m;
    pivot.add(mesh);
    group.add(pivot);
    keyMeshes.push(mesh);
    const frontDist = black ? 0.052 - KEY_PIVOT_Z : -KEY_PIVOT_Z;
    keys.set(m, {
      midi: m, black, pivot, mesh, mat, x,
      maxAngle: KEY_DIP / frontDist * (black ? 1.1 : 1),
      value: 0, // 0 = 抬起 1 = 按到底
      target: 0,
      count: 0, // 同时按住的次数(重复音时避免提前抬键)
      hits: 0, // 累计按下的次数,触键特效靠它发现新的一击
      glow: 0,
    });
  }

  // ---------- 大盖(撑开约 34°,铰链在低音侧) ----------
  const lidPivot = new THREE.Group();
  lidPivot.position.set(-CASE_HALF, Y_RIM_TOP + 0.002, 0);
  lidPivot.rotation.z = LID_ANGLE;
  {
    const lidPts = outerPts.filter((p) => p.y > LID_FRONT + 0.005);
    lidPts.unshift(new THREE.Vector2(CASE_HALF, LID_FRONT));
    lidPts.push(new THREE.Vector2(-CASE_HALF, LID_FRONT));
    const shape = new THREE.Shape(lidPts);
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: 0.02, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 3, curveSegments: 60,
    });
    g.rotateX(-Math.PI / 2);
    g.translate(CASE_HALF, 0, -RIM_FRONT);
    const lid = new THREE.Mesh(g, lacquer);
    lid.castShadow = true;
    lidPivot.add(lid);
    // 前翻盖折叠在大盖上
    const flapShape = new THREE.Shape([
      new THREE.Vector2(-CASE_HALF + 0.004, 0.0),
      new THREE.Vector2(CASE_HALF - 0.004, 0.0),
      new THREE.Vector2(CASE_HALF - 0.004, 0.36),
      new THREE.Vector2(-CASE_HALF + 0.004, 0.36),
    ]);
    const fg = new THREE.ExtrudeGeometry(flapShape, { depth: 0.016, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 2 });
    fg.rotateX(-Math.PI / 2);
    fg.translate(CASE_HALF, 0.027, -RIM_FRONT - LID_FRONT - 0.004);
    lidPivot.add(new THREE.Mesh(fg, lacquer));
    // 铰链
    [0.6, 1.35, 2.1].forEach((v) => {
      const h = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.09, 12), brass);
      h.rotation.x = Math.PI / 2;
      h.position.set(-0.004, 0.0, -(RIM_FRONT + v));
      lidPivot.add(h);
    });
  }
  group.add(lidPivot);

  // 顶杆:从侧板顶部撑到大盖下方
  {
    const v = 1.22;
    let best = outerPts[0];
    outerPts.forEach((p) => {
      if (p.x > 0 && Math.abs(p.y - v) < Math.abs(best.y - v)) best = p;
    });
    const baseX = best.x - 0.06;
    const base = toLocal(baseX, v, Y_RIM_TOP);
    const xRel = baseX + CASE_HALF - 0.1;
    const top = new THREE.Vector3(-CASE_HALF + xRel * Math.cos(LID_ANGLE), Y_RIM_TOP + xRel * Math.sin(LID_ANGLE) - 0.004, base.z);
    const stick = cylinderBetween(base, top, 0.011, lacquer, 14);
    stick.castShadow = true;
    group.add(stick);
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.012, 16), brass);
    cup.position.copy(base);
    group.add(cup);
  }

  // ---------- 谱架 ----------
  const desk = new THREE.Group();
  desk.position.set(0, Y_RIM_TOP - 0.02, -0.385);
  desk.rotation.x = -0.24;
  {
    // 面板:上缘中央微微隆起,四周嵌一圈细铜线
    const W = 0.5, H = 0.285;
    const face = new THREE.Shape();
    face.moveTo(-W, 0);
    face.lineTo(W, 0);
    face.lineTo(W, H - 0.05);
    face.bezierCurveTo(W, H - 0.006, W - 0.04, H - 0.012, W - 0.1, H - 0.008);
    face.bezierCurveTo(0.22, H - 0.004, 0.16, H + 0.022, 0, H + 0.022);
    face.bezierCurveTo(-0.16, H + 0.022, -0.22, H - 0.004, -W + 0.1, H - 0.008);
    face.bezierCurveTo(-W + 0.04, H - 0.012, -W, H - 0.006, -W, H - 0.05);
    face.closePath();
    const g = new THREE.ExtrudeGeometry(face, { depth: 0.01, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 3, curveSegments: 36 });
    g.translate(0, 0.008, -0.0165);
    const board = new THREE.Mesh(g, lacquer);
    board.castShadow = true;
    board.receiveShadow = true;
    desk.add(board);
    const inlay = face.getSpacedPoints(220).map((p) => new THREE.Vector3(p.x * 0.968, 0.008 + 0.009 + p.y * 0.935, -0.0032));
    desk.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(inlay, true), 420, 0.0009, 5, true), brass));
    const ledge = new THREE.Mesh(new RoundedBoxGeometry(1.0, 0.016, 0.05, 4, 0.006), lacquer);
    ledge.position.set(0, 0.012, 0.018);
    ledge.castShadow = true;
    desk.add(ledge);
    const lip = new THREE.Mesh(new RoundedBoxGeometry(1.0, 0.012, 0.007, 3, 0.003), lacquer);
    lip.position.set(0, 0.022, 0.04);
    desk.add(lip);
  }
  group.add(desk);
  // 谱架滑轨
  [-1, 1].forEach((side) => {
    const rail = new THREE.Mesh(new RoundedBoxGeometry(0.026, 0.02, 0.2, 3, 0.005), lacquer);
    rail.position.set(side * 0.44, Y_RIM_TOP - 0.032, -0.4);
    group.add(rail);
    const post = new THREE.Mesh(new RoundedBoxGeometry(0.02, 0.09, 0.02, 2, 0.004), lacquer);
    post.position.set(side * 0.44, Y_RIM_TOP - 0.078, -0.33);
    group.add(post);
  });

  // ---------- 琴腿(车削造型 + 黄铜脚轮) ----------
  {
    const prof = [
      [0.0, 0.0], [0.03, 0.0], [0.036, 0.03], [0.042, 0.06], [0.05, 0.07], [0.046, 0.1],
      [0.042, 0.25], [0.048, 0.4], [0.056, 0.5], [0.07, 0.53], [0.074, 0.56], [0.064, 0.58],
      [0.08, 0.6], [0.08, Y_FLOOR_CASE - 0.04], [0.0, Y_FLOOR_CASE - 0.04],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const legGeo = new THREE.LatheGeometry(prof, 40);
    const legPos = [toLocal(-0.66, 0.08), toLocal(0.66, 0.08), toLocal(-0.42, 2.08)];
    legPos.forEach((p) => {
      const leg = new THREE.Mesh(legGeo, lacquer);
      leg.position.set(p.x, 0.04, p.z);
      leg.castShadow = true;
      group.add(leg);
      const block = new THREE.Mesh(new RoundedBoxGeometry(0.17, 0.05, 0.17, 3, 0.01), lacquer);
      block.position.set(p.x, Y_FLOOR_CASE - 0.025, p.z);
      group.add(block);
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.025, 20), brass);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(p.x, 0.03, p.z);
      group.add(wheel);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.006, 8, 24), brass);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(p.x, 0.075, p.z);
      group.add(ring);
    });
  }

  // ---------- 踏板琴箱(Lyre)+ 三个黄铜踏板 ----------
  const pedals = [];
  {
    const lyre = new THREE.Group();
    lyre.position.set(0, 0, -0.32);
    const sideShape = new THREE.Shape();
    sideShape.moveTo(0, 0.12);
    sideShape.bezierCurveTo(0.06, 0.25, -0.04, 0.42, 0.03, 0.6);
    sideShape.lineTo(0.0, 0.6);
    sideShape.bezierCurveTo(-0.07, 0.42, 0.03, 0.25, -0.03, 0.12);
    sideShape.closePath();
    const sideGeo = new THREE.ExtrudeGeometry(sideShape, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.005, bevelSize: 0.005, bevelSegments: 2 });
    sideGeo.translate(0, 0, -0.0175);
    [-1, 1].forEach((side) => {
      const s = new THREE.Mesh(sideGeo, lacquer);
      s.position.x = side * 0.1;
      s.rotation.y = Math.PI / 2;
      s.castShadow = true;
      lyre.add(s);
    });
    // 黄铜竖杆
    [-0.035, 0, 0.035].forEach((x) => {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.42, 8), brass);
      rod.position.set(x, 0.38, 0);
      lyre.add(rod);
    });
    const box = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.07, 0.13, 3, 0.012), lacquer);
    box.position.set(0, 0.085, 0.0);
    box.castShadow = true;
    lyre.add(box);
    const topRail = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.04, 0.09, 3, 0.01), lacquer);
    topRail.position.set(0, Y_FLOOR_CASE - 0.02, 0);
    lyre.add(topRail);
    // 斜撑杆
    lyre.add(cylinderBetween(new THREE.Vector3(0, 0.1, -0.06), new THREE.Vector3(0, Y_FLOOR_CASE, -0.55), 0.012, lacquer));
    const pedalGeo = new RoundedBoxGeometry(0.032, 0.012, 0.15, 3, 0.005);
    pedalGeo.translate(0, 0, 0.075);
    [-0.06, 0, 0.06].forEach((x, i) => {
      const pv = new THREE.Group();
      pv.position.set(x, 0.075, 0.03);
      const pedal = new THREE.Mesh(pedalGeo, brass);
      pedal.castShadow = true;
      pv.add(pedal);
      lyre.add(pv);
      pedals.push({ pivot: pv, value: 0, target: 0, name: ["una corda", "sostenuto", "sustain"][i] });
    });
    group.add(lyre);
  }

  // ---------- 琴凳 ----------
  {
    const bench = new THREE.Group();
    bench.position.set(0, 0, 0.62);
    const seat = new THREE.Mesh(tuftedSeat(0.6, 0.075, 0.34), leather);
    seat.position.y = 0.5;
    seat.castShadow = true;
    bench.add(seat);
    const frame = new THREE.Mesh(new RoundedBoxGeometry(0.58, 0.07, 0.3, 3, 0.01), lacquer);
    frame.position.y = 0.44;
    bench.add(frame);
    [[-0.25, -0.12], [0.25, -0.12], [-0.25, 0.12], [0.25, 0.12]].forEach(([x, z]) => {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.016, 0.42, 16), lacquer);
      leg.position.set(x, 0.21, z);
      leg.castShadow = true;
      bench.add(leg);
    });
    [-1, 1].forEach((s) => {
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.02, 20), brass);
      knob.rotation.z = Math.PI / 2;
      knob.position.set(s * 0.3, 0.44, 0);
      bench.add(knob);
    });
    group.add(bench);
  }

  group.traverse((o) => {
    if (o.isMesh && o.castShadow === false && o !== rim) o.receiveShadow = true;
  });

  // ---------- 动画 ----------
  const tmpM = new THREE.Matrix4();
  let sustainValue = 0;
  let sustainTarget = 0;
  let glowEnabled = true;
  let glowScale = 1;
  const glowOf = (k) => (k.black ? 0.7 * glowScale * glowScale : 0.34 * glowScale); // 黑键压得更低,免得看着像木头
  const damperValues = new Float32Array(DAMPER_COUNT);
  let motion = null; // 双手按谱演奏时,琴键跟着手指走:每键两个数(键、槌)

  function writeDampers() {
    for (let k = 0; k < DAMPER_COUNT; k++) {
      const key = keys.get(LOW_MIDI + k);
      const lift = Math.max(key.value, sustainValue);
      damperValues[k] = lift;
      const p = damperBase[k];
      const y = p.y + lift * 0.016;
      tmpM.makeTranslation(p.x, y + 0.005 + 0.017 + 0.005, p.z);
      dampersWood.setMatrixAt(k, tmpM);
      tmpM.makeTranslation(p.x, y + 0.005, p.z);
      dampersFelt.setMatrixAt(k, tmpM);
    }
    dampersWood.instanceMatrix.needsUpdate = true;
    dampersFelt.instanceMatrix.needsUpdate = true;
  }
  writeDampers();

  function update(dt) {
    let dampersDirty = false;
    keys.forEach((k) => {
      const goal = k.count > 0 ? 1 : 0;
      k.target = goal;
      const led = motion ? motion[(k.midi - LOW_MIDI) * 2] : 0;
      if (led > 0) {
        k.value = led;
        k.pivot.rotation.x = led * k.maxAngle;
        dampersDirty = true;
      } else if (k.value !== goal) {
        // 按下快、回弹稍慢,接近真琴键的手感
        const rate = goal > k.value ? 55 : 22;
        k.value += (goal - k.value) * Math.min(1, dt * rate);
        if (Math.abs(goal - k.value) < 0.002) k.value = goal;
        k.pivot.rotation.x = k.value * k.maxAngle;
        dampersDirty = true;
      }
      const glowGoal = glowEnabled && k.count > 0 ? 1 : 0;
      if (k.glow !== glowGoal) {
        k.glow += (glowGoal - k.glow) * Math.min(1, dt * (glowGoal ? 30 : 8));
        if (Math.abs(glowGoal - k.glow) < 0.004) k.glow = glowGoal;
        k.mat.emissiveIntensity = k.glow * glowOf(k);
      }
    });
    if (sustainValue !== sustainTarget) {
      sustainValue += (sustainTarget - sustainValue) * Math.min(1, dt * 14);
      if (Math.abs(sustainTarget - sustainValue) < 0.002) sustainValue = sustainTarget;
      dampersDirty = true;
    }
    pedals.forEach((p) => {
      if (p.value !== p.target) {
        p.value += (p.target - p.value) * Math.min(1, dt * 16);
        if (Math.abs(p.target - p.value) < 0.002) p.value = p.target;
        p.pivot.rotation.x = p.value * 0.09;
      }
    });
    if (dampersDirty) writeDampers();
  }

  function press(midi) {
    const k = keys.get(midi);
    if (!k) return;
    // 同音反复:先让琴键弹起一点再按下,看得出"再敲一次"
    if (k.count > 0) k.value = Math.min(k.value, 0.45);
    k.count++;
    k.hits++;
  }
  function release(midi) {
    const k = keys.get(midi);
    if (!k) return;
    k.count = Math.max(0, k.count - 1);
  }
  function releaseAll() {
    keys.forEach((k) => (k.count = 0));
  }
  function setSustain(on) {
    sustainTarget = on ? 1 : 0;
    pedals[2].target = on ? 1 : 0;
  }
  function setGlow(on) {
    glowEnabled = !!on;
  }
  // 沉浸模式下把发光压低,只留一点暖色提示
  function setGlowScale(v) {
    glowScale = v;
    keys.forEach((k) => (k.mat.emissiveIntensity = k.glow * glowOf(k)));
  }
  function keyTopWorld(midi, target = new THREE.Vector3()) {
    const k = keys.get(midi);
    if (!k) return null;
    target.set(k.x, 0.02 + (k.black ? BLACK_RISE : 0), (k.black ? BLACK_FRONT_Z - 0.03 : -0.03) - KEY_PIVOT_Z);
    return k.pivot.localToWorld(target);
  }

  return {
    group, keys, keyMeshes, desk, fallboard, update, press, release, releaseAll, setSustain, setGlow, setGlowScale, keyTopWorld,
    setKeyMotion(data) {
      motion = data;
    },
    get glowing() {
      return glowEnabled;
    },
    deskPaperAnchor: { y: 0.02, z: 0.004 }, // 谱纸放在谱架托条上方
  };
}

