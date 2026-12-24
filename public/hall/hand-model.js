// 演奏者的手:外形与材质。
// 底模是 WebXR 通用手模(@webxr-input-profiles/assets,MIT 许可,25 个关节),这里在它的基础上:
//   · 焊接顶点并做两次 Loop 细分(1.3k → 约 2 万顶点),消掉低模棱角
//   · 雕出骨节、伸肌腱、手背静脉、指骨粗细,烘焙肤色差异(指节/指尖泛红、静脉偏冷、掌心偏浅)
//   · 逐指贴合生成指甲片(月牙白、游离缘)
//   · 皮肤着色器:毛孔与皮纹、指节横纹、近似次表面散射
//   · 礼服袖:白衬衫袖口 + 金袖扣 + 黑色羊毛外套袖
// 手的局部坐标(右手,掌心朝下):x 向小指,y 向手背,z 指向手腕;原点在腕关节。左手由右手镜像得到。

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const MODEL_URLS = [
  "https://cdn.jsdelivr.net/npm/@webxr-input-profiles/assets@1.0.19/dist/profiles/generic-hand/right.glb",
  "https://unpkg.com/@webxr-input-profiles/assets@1.0.19/dist/profiles/generic-hand/right.glb",
];
const FINGER_NAMES = ["thumb", "index-finger", "middle-finger", "ring-finger", "pinky-finger"];

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const gauss = (x, s) => Math.exp(-(x * x) / (s * s));

// ---------- 底模:载入 → 统一坐标 → 焊接 ----------
async function loadBase() {
  const loader = new GLTFLoader();
  let gltf = null, lastErr = null;
  for (const url of MODEL_URLS) {
    try {
      gltf = await loader.loadAsync(url);
      break;
    } catch (e) {
      lastErr = e;
    }
  }
  if (!gltf) throw lastErr || new Error("手部模型加载失败");
  gltf.scene.updateMatrixWorld(true);
  let mesh = null;
  gltf.scene.traverse((o) => {
    if (o.isSkinnedMesh) mesh = o;
  });
  const canon = (v) => new THREE.Vector3(v.z, v.x, v.y); // 模型坐标 → 手的局部坐标
  const wrist = canon(new THREE.Vector3().setFromMatrixPosition(gltf.scene.getObjectByName("wrist").matrixWorld));
  const boneNames = mesh.skeleton.bones.map((b) => b.name);
  const joints = {}, ups = {};
  mesh.skeleton.bones.forEach((b) => {
    joints[b.name] = canon(new THREE.Vector3().setFromMatrixPosition(b.matrixWorld)).sub(wrist);
    ups[b.name] = canon(new THREE.Vector3().setFromMatrixColumn(b.matrixWorld, 1)).normalize();
  });

  const g = mesh.geometry;
  const map = new Map();
  const remap = new Uint32Array(g.attributes.position.count);
  const pos = [], weights = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < remap.length; i++) {
    v.fromBufferAttribute(g.attributes.position, i);
    const key = `${Math.round(v.x * 2e4)},${Math.round(v.y * 2e4)},${Math.round(v.z * 2e4)}`;
    let id = map.get(key);
    if (id === undefined) {
      id = pos.length;
      map.set(key, id);
      pos.push(canon(v).sub(wrist));
      const w = new Float32Array(boneNames.length);
      for (let k = 0; k < 4; k++) w[g.attributes.skinIndex.getComponent(i, k)] += g.attributes.skinWeight.getComponent(i, k);
      weights.push(w);
    }
    remap[i] = id;
  }
  const tris = [];
  for (let i = 0; i < g.index.count; i += 3) {
    const a = remap[g.index.getX(i)], b = remap[g.index.getX(i + 1)], c = remap[g.index.getX(i + 2)];
    if (a !== b && b !== c && c !== a) tris.push([a, b, c]);
  }
  return { pos, weights, tris, joints, ups, boneNames };
}

// ---------- Loop 细分(蒙皮权重一起插值) ----------
function subdivide({ pos, weights, tris }) {
  const nv = pos.length;
  const edges = new Map();
  const nbrs = Array.from({ length: nv }, () => new Set());
  const edge = (a, b, opp) => {
    const key = a < b ? a * nv + b : b * nv + a;
    let e = edges.get(key);
    if (!e) edges.set(key, (e = { a, b, opp: [], id: 0 }));
    e.opp.push(opp);
    nbrs[a].add(b);
    nbrs[b].add(a);
    return e;
  };
  const triEdges = tris.map(([a, b, c]) => [edge(a, b, c), edge(b, c, a), edge(c, a, b)]);
  const nb = weights[0].length;
  const mix = (terms) => {
    const p = new THREE.Vector3();
    const w = new Float32Array(nb);
    terms.forEach(([i, k]) => {
      p.addScaledVector(pos[i], k);
      const src = weights[i];
      for (let j = 0; j < nb; j++) w[j] += src[j] * k;
    });
    return [p, w];
  };
  const boundary = new Map();
  edges.forEach((e) => {
    if (e.opp.length !== 1) return;
    [[e.a, e.b], [e.b, e.a]].forEach(([p, q]) => {
      if (!boundary.has(p)) boundary.set(p, []);
      boundary.get(p).push(q);
    });
  });
  const outP = [], outW = [];
  for (let i = 0; i < nv; i++) {
    let terms;
    const bd = boundary.get(i);
    if (bd && bd.length === 2) terms = [[i, 0.75], [bd[0], 0.125], [bd[1], 0.125]];
    else {
      const n = nbrs[i].size;
      const beta = n === 3 ? 3 / 16 : 3 / (8 * n);
      terms = [[i, 1 - n * beta]];
      nbrs[i].forEach((j) => terms.push([j, beta]));
    }
    const [p, w] = mix(terms);
    outP.push(p);
    outW.push(w);
  }
  edges.forEach((e) => {
    const [p, w] = mix(e.opp.length === 2 ? [[e.a, 0.375], [e.b, 0.375], [e.opp[0], 0.125], [e.opp[1], 0.125]] : [[e.a, 0.5], [e.b, 0.5]]);
    e.id = outP.length;
    outP.push(p);
    outW.push(w);
  });
  const outT = [];
  tris.forEach(([a, b, c], i) => {
    const [ab, bc, ca] = triEdges[i].map((e) => e.id);
    outT.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
  });
  return { pos: outP, weights: outW, tris: outT };
}

function computeNormals(pos, tris) {
  const nor = pos.map(() => new THREE.Vector3());
  const ab = new THREE.Vector3(), ac = new THREE.Vector3();
  tris.forEach(([a, b, c]) => {
    ab.subVectors(pos[b], pos[a]);
    ac.subVectors(pos[c], pos[a]);
    ab.cross(ac);
    nor[a].add(ab);
    nor[b].add(ab);
    nor[c].add(ab);
  });
  nor.forEach((n) => n.normalize());
  return nor;
}

// ---------- 雕刻 + 烘焙 + 指甲 ----------
function buildRightHand(base) {
  const { joints, ups, boneNames } = base;
  const { pos, weights, tris } = subdivide(subdivide(base));
  const boneId = Object.fromEntries(boneNames.map((n, i) => [n, i]));

  // 每根手指的关节链(拇指没有中节)
  const fingers = FINGER_NAMES.map((name, f) => {
    const chain = f === 0
      ? ["thumb-metacarpal", "thumb-phalanx-proximal", "thumb-phalanx-distal", "thumb-tip"]
      : [`${name}-phalanx-proximal`, `${name}-phalanx-intermediate`, `${name}-phalanx-distal`, `${name}-tip`];
    const ids = boneNames.map((n, i) => (n.startsWith(name) && !(f > 0 && n.endsWith("metacarpal")) ? i : -1)).filter((i) => i >= 0);
    const axis = joints[chain[3]].clone().sub(joints[chain[2]]).normalize();
    const up = ups[chain[2]].clone();
    up.addScaledVector(axis, -up.dot(axis)).normalize();
    return { f, name, chain, ids, axis, up, side: new THREE.Vector3().crossVectors(up, axis).normalize() };
  });
  const ownWeight = new Float32Array(weights.length);
  const owner = weights.map((w, i) => {
    let best = -1, bw = 0.45;
    fingers.forEach((fg) => {
      const s = fg.ids.reduce((sum, i) => sum + w[i], 0);
      if (s > bw) {
        bw = s;
        best = fg.f;
      }
    });
    ownWeight[i] = best < 0 ? 0 : smooth(0.45, 0.85, bw); // 指根处渐变,避免雕刻细节突然断开
    return best;
  });

  // 指尖长度、指腹半径
  const rel = new THREE.Vector3();
  fingers.forEach((fg) => {
    const D = joints[fg.chain[2]];
    let end = 0;
    pos.forEach((p, i) => {
      if (owner[i] === fg.f) end = Math.max(end, rel.subVectors(p, D).dot(fg.axis));
    });
    fg.end = end;
    if (fg.f === 0) {
      // 拇指末节是扁的:用截面的主轴方向校正指甲朝向
      let xx = 0, yy = 0, xy = 0, mx = 0, my = 0, n = 0;
      const ring = [];
      pos.forEach((p, i) => {
        if (owner[i] !== 0) return;
        rel.subVectors(p, D);
        if (Math.abs(rel.dot(fg.axis) - (end - 0.009)) < 0.004) ring.push([rel.dot(fg.side), rel.dot(fg.up)]);
      });
      ring.forEach(([a, b]) => ((mx += a), (my += b), n++));
      ring.forEach(([a, b]) => ((xx += (a - mx / n) ** 2), (yy += (b - my / n) ** 2), (xy += (a - mx / n) * (b - my / n))));
      const roll = 0.5 * Math.atan2(2 * xy, xx - yy);
      fg.up.applyAxisAngle(fg.axis, new THREE.Vector3().crossVectors(fg.side, fg.up).dot(fg.axis) > 0 ? roll : -roll).normalize();
      fg.side.crossVectors(fg.up, fg.axis).normalize();
    }
    const at = (a) => {
      let hw = 0, lo = 0, hi = 0;
      pos.forEach((p, i) => {
        if (owner[i] !== fg.f) return;
        rel.subVectors(p, D);
        if (Math.abs(rel.dot(fg.axis) - a) > 0.0018) return;
        hw = Math.max(hw, Math.abs(rel.dot(fg.side)));
        lo = Math.min(lo, rel.dot(fg.up));
        hi = Math.max(hi, rel.dot(fg.up));
      });
      return { hw, lo, hi };
    };
    fg.nailLen = [0.0142, 0.0112, 0.0118, 0.0113, 0.0092][fg.f];
    fg.nailTip = end - 0.0014;
    fg.nailHalf = at(fg.nailTip - fg.nailLen * 0.5).hw * 0.76;
    fg.padBack = 0.0066; // 指腹接触球心到指尖的距离
    const pad = at(end - fg.padBack);
    fg.padRadius = Math.min(0.0078, Math.max(0.0055, -pad.lo));
  });

  let nor = computeNormals(pos, tris);
  const color = new Float32Array(pos.length * 3).fill(1);
  const detail = new Float32Array(pos.length * 4); // x: 离最近指节的轴向距离(mm) y: 横纹强度 z: 掌面程度 w: 倾向油亮
  const displaced = pos.map((p) => p.clone());

  // 手背静脉:几条略微弯曲的折线(x, z)
  const veins = [
    [[-0.016, -0.02], [-0.012, -0.04], [-0.014, -0.058], [-0.01, -0.078]],
    [[0.004, -0.018], [0.0075, -0.036], [0.004, -0.052], [0.0085, -0.074]],
    [[0.0075, -0.036], [0.018, -0.05], [0.024, -0.068]],
    [[-0.012, -0.04], [-0.002, -0.05], [0.004, -0.052]],
    [[0.02, -0.02], [0.022, -0.036], [0.018, -0.05]],
  ];
  const segDist = (px, pz, a, b) => {
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const t = Math.min(1, Math.max(0, ((px - a[0]) * dx + (pz - a[1]) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(px - a[0] - dx * t, pz - a[1] - dz * t);
  };

  pos.forEach((p, i) => {
    const n = nor[i];
    let push = 0; // 沿法线位移(米)
    let red = 0, vein = 0, fold = 0, crease = 0, axial = 0;
    const dorsal = smooth(0.15, 0.75, n.y);
    const palm = smooth(0.1, -0.6, n.y);

    // 掌指关节(拳峰)、伸肌腱、关节之间的凹陷
    for (let f = 1; f < 5; f++) {
      const M = joints[fingers[f].chain[0]];
      const d = Math.hypot(p.x - M.x, p.z - M.z - 0.002);
      push += dorsal * 0.0017 * gauss(d, 0.0085);
      red += dorsal * 0.55 * gauss(d, 0.0095);
      const wx = M.x * 0.34, wz = -0.012;
      const along = (p.z - M.z) / (wz - M.z);
      if (along > 0 && along < 1) {
        const lx = M.x + (wx - M.x) * along;
        push += dorsal * 0.0012 * gauss(p.x - lx, 0.0025) * smooth(0, 0.12, along) * smooth(1, 0.55, along);
      }
      if (f < 4) {
        const N = joints[fingers[f + 1].chain[0]];
        push -= dorsal * 0.0011 * gauss(Math.hypot(p.x - (M.x + N.x) / 2, p.z - (M.z + N.z) / 2 - 0.004), 0.007);
      }
    }
    for (const line of veins) {
      for (let k = 0; k < line.length - 1; k++) vein = Math.max(vein, gauss(segDist(p.x + Math.sin(p.z * 260) * 0.0008, p.z, line[k], line[k + 1]), 0.0017));
    }
    vein *= dorsal * (owner[i] < 0 ? 1 : 0);
    push += vein * 0.0007;

    // 手指:指节略粗、指骨中段略细;横纹;指尖泛红
    if (owner[i] >= 0) {
      const fg = fingers[owner[i]];
      const back = smooth(-0.1, 0.6, n.dot(fg.up));
      const front = smooth(-0.1, -0.6, n.dot(fg.up));
      const D = joints[fg.chain[2]], P = joints[fg.chain[1]], R = joints[fg.chain[0]];
      const own = ownWeight[i];
      const axP = D.clone().sub(P).normalize();
      const aD = rel.subVectors(p, D).dot(fg.axis);
      const aP = rel.subVectors(p, P).dot(axP);
      const len = D.distanceTo(P), len0 = P.distanceTo(R);
      push += own * (0.00055 * gauss(aP, 0.0062) + 0.0003 * gauss(aD, 0.0045));
      push -= own * (0.0005 * gauss(aP - len * 0.5, 0.006) + 0.0006 * gauss(aP + len0 * 0.45, 0.01));
      const cP = gauss(aP - 0.0005, 0.0062) * back, cD = gauss(aD + 0.0008, 0.0036) * back * 0.75;
      const fP = gauss(aP, 0.0022) * front * 0.7, fD = gauss(aD, 0.002) * front * 0.7;
      crease = own * Math.max(cP, cD, fP, fD);
      axial = (cP + fP >= cD + fD ? aP : aD) * 1000;
      red += own * 0.62 * cP + 0.4 * cD + 0.6 * smooth(fg.end - 0.016, fg.end - 0.001, aD) * (0.45 + 0.55 * front);
      // 指甲周围:甲沟压暗、近端甲襞微微隆起
      rel.subVectors(p, D);
      const u = rel.dot(fg.side) / fg.nailHalf;
      const v = (aD - (fg.nailTip - fg.nailLen)) / fg.nailLen;
      if (rel.dot(fg.up) > 0) {
        const e = Math.max(Math.abs(u) - 1, (Math.abs(v - 0.5) - 0.5) * 1.4);
        fold = gauss(e, 0.2) * (v < 1.05 ? 1 : 0);
        push += 0.00035 * gauss(e - 0.32, 0.22) * (v < 0.9 ? 1 : 0) * back;
        if (e < -0.02) push -= 0.00035;
      }
    }

    displaced[i].addScaledVector(n, push);
    red = Math.min(1, red);
    const r = 1 + 0.05 * red - 0.1 * vein - 0.3 * fold + 0.05 * palm;
    const g = 1 - 0.17 * red - 0.05 * vein - 0.44 * fold + 0.015 * palm;
    const b = 1 - 0.19 * red + 0.05 * vein - 0.44 * fold + 0.03 * palm;
    color[i * 3] = r;
    color[i * 3 + 1] = g;
    color[i * 3 + 2] = b;
    detail[i * 4] = axial;
    detail[i * 4 + 1] = crease;
    detail[i * 4 + 2] = palm;
    detail[i * 4 + 3] = red;
  });
  nor = computeNormals(displaced, tris);

  // 指甲片:从手背方向把一张网格投到指尖表面,再按弧度抬起
  const nail = { pos: [], color: [], bone: [], index: [] };
  const NU = 24, NV = 30;
  const ray = new THREE.Ray(), hit = new THREE.Vector3();
  fingers.forEach((fg) => {
    const D = joints[fg.chain[2]];
    const local = tris.filter(([a, b, c]) => owner[a] === fg.f && owner[b] === fg.f && owner[c] === fg.f && rel.subVectors(displaced[a], D).dot(fg.axis) > fg.end - fg.nailLen - 0.008);
    const height = (s, a) => {
      ray.origin.copy(D).addScaledVector(fg.axis, a).addScaledVector(fg.side, s).addScaledVector(fg.up, 0.03);
      ray.direction.copy(fg.up).negate();
      let best = null;
      for (const [x, y, z] of local) {
        if (!ray.intersectTriangle(displaced[x], displaced[y], displaced[z], false, hit)) continue;
        const h = rel.subVectors(hit, D).dot(fg.up);
        if (best === null || h > best) best = h;
      }
      return best;
    };
    const start = nail.pos.length;
    // 用一张二次曲面拟合甲床(只取指尖弯下去之前的部分),指甲因此总是光滑的一片
    const basis = (s, a) => [1, a, a * a * 60, s, s * s * 60, s * a * 60];
    const A = Array.from({ length: 6 }, () => new Float64Array(7));
    const a0 = fg.nailTip - fg.nailLen, mid = a0 + fg.nailLen * 0.45;
    for (let j = 0; j <= 12; j++) {
      for (let k = 0; k <= 12; k++) {
        const a = a0 - 0.001 + ((fg.end - 0.0055 - a0 + 0.001) * j) / 12, q = ((k / 12) * 2 - 1) * fg.nailHalf * 0.8;
        const h = height(q, a);
        if (h === null) continue;
        const b = basis(q, a - mid);
        for (let r = 0; r < 6; r++) {
          for (let c = 0; c < 6; c++) A[r][c] += b[r] * b[c];
          A[r][6] += b[r] * h;
        }
      }
    }
    for (let r = 0; r < 6; r++) {
      let piv = r;
      for (let q = r + 1; q < 6; q++) if (Math.abs(A[q][r]) > Math.abs(A[piv][r])) piv = q;
      [A[r], A[piv]] = [A[piv], A[r]];
      const d = A[r][r] || 1e-12;
      for (let c = r; c < 7; c++) A[r][c] /= d;
      for (let q = 0; q < 6; q++) if (q !== r) {
        const m = A[q][r];
        for (let c = r; c < 7; c++) A[q][c] -= m * A[r][c];
      }
    }
    const coef = A.map((row) => row[6]);
    coef[2] = THREE.MathUtils.clamp(coef[2], -0.12, 0.02); // 纵向弧度不要太大
    coef[4] = Math.min(coef[4], -0.6); // 横向必须拱起
    const bed = (q, a) => basis(q, a - mid).reduce((sum, b, r) => sum + b * coef[r], 0);
    // 甲床:指甲下面的皮肤压到曲面以下,不会从指甲里钻出来
    displaced.forEach((p, i) => {
      if (owner[i] !== fg.f) return;
      rel.subVectors(p, D);
      const a = rel.dot(fg.axis), q = rel.dot(fg.side), h = rel.dot(fg.up);
      if (h < 0 || a < a0 || a > fg.nailTip + 0.0006 || Math.abs(q) > fg.nailHalf) return;
      const over = h - (bed(q, a) - 0.00025);
      if (over > 0) p.addScaledVector(fg.up, -over);
    });
    for (let j = 0; j <= NV; j++) {
      const v = j / NV;
      const a = fg.nailTip - fg.nailLen + fg.nailLen * 1.06 * v;
      // 近端圆弧(甲襞)与前端圆弧(游离缘)
      const round = Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, 0.4 - v) / 0.4, 2.4))) * Math.sqrt(Math.max(0.12, 1 - Math.pow(Math.max(0, v - 0.76) / 0.26, 2) * 0.9));
      for (let k = 0; k <= NU; k++) {
        const u = (k / NU) * 2 - 1;
        const s = u * fg.nailHalf * Math.max(0.02, round);
        const edge = Math.max(Math.pow(Math.abs(u), 10) * smooth(1.02, 0.7, v), Math.pow(1 - v, 8));
        const h = bed(s, a) + 0.00022 - 0.0006 * edge;
        nail.pos.push(new THREE.Vector3().copy(D).addScaledVector(fg.axis, a).addScaledVector(fg.side, s).addScaledVector(fg.up, h));
        const lunula = smooth(0.3, 0.2, v + u * u * 0.12) * (fg.f === 4 ? 0.3 : 0.75);
        const free = smooth(0.885, 0.915, v - u * u * 0.05 + 0.02);
        const c = new THREE.Color(0.7, 0.36, 0.28).lerp(new THREE.Color(0.8, 0.56, 0.47), lunula * 0.6).lerp(new THREE.Color(0.82, 0.7, 0.57), free * 0.8);
        const shade = 1 - 0.28 * Math.pow(Math.abs(u), 6);
        nail.color.push(c.r * shade, c.g * shade, c.b * shade);
        nail.bone.push(boneId[fg.chain[2]]);
        if (j < NV && k < NU) {
          const q = start + j * (NU + 1) + k;
          nail.index.push(q, q + 1, q + NU + 1, q + 1, q + NU + 2, q + NU + 1);
        }
      }
    }
  });
  nor = computeNormals(displaced, tris);
  // 保证指甲法线朝外
  {
    const [a, b, c] = nail.index;
    const n = nail.pos[b].clone().sub(nail.pos[a]).cross(nail.pos[c].clone().sub(nail.pos[a]));
    if (n.dot(fingers[0].up) < 0) for (let i = 0; i < nail.index.length; i += 3) [nail.index[i + 1], nail.index[i + 2]] = [nail.index[i + 2], nail.index[i + 1]];
  }

  return { pos: displaced, nor, tris, weights, color, detail, nail, joints, ups, boneNames, boneId, fingers };
}

// 数据 → BufferGeometry;mirror = -1 时镜像成左手
function toGeometries(data, mirror) {
  const nv = data.pos.length;
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), SI = new Uint16Array(nv * 4), SW = new Float32Array(nv * 4);
  for (let i = 0; i < nv; i++) {
    P.set([data.pos[i].x * mirror, data.pos[i].y, data.pos[i].z], i * 3);
    N.set([data.nor[i].x * mirror, data.nor[i].y, data.nor[i].z], i * 3);
    const top = [...data.weights[i]].map((w, j) => [w, j]).sort((a, b) => b[0] - a[0]).slice(0, 4);
    const sum = top.reduce((s, [w]) => s + w, 0) || 1;
    top.forEach(([w, j], k) => {
      SI[i * 4 + k] = j;
      SW[i * 4 + k] = w / sum;
    });
  }
  const flip = (idx) => {
    if (mirror < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    return idx;
  };
  const skin = new THREE.BufferGeometry();
  skin.setAttribute("position", new THREE.BufferAttribute(P, 3));
  skin.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  skin.setAttribute("color", new THREE.BufferAttribute(data.color, 3));
  skin.setAttribute("aDetail", new THREE.BufferAttribute(data.detail, 4));
  skin.setAttribute("skinIndex", new THREE.BufferAttribute(SI, 4));
  skin.setAttribute("skinWeight", new THREE.BufferAttribute(SW, 4));
  skin.setIndex(flip(data.tris.flat()));

  const nail = new THREE.BufferGeometry();
  const nn = data.nail.pos.length;
  nail.setAttribute("position", new THREE.Float32BufferAttribute(data.nail.pos.flatMap((p) => [p.x * mirror, p.y, p.z]), 3));
  nail.setAttribute("color", new THREE.Float32BufferAttribute(data.nail.color, 3));
  nail.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(data.nail.bone.flatMap((b) => [b, 0, 0, 0]), 4));
  nail.setAttribute("skinWeight", new THREE.Float32BufferAttribute(new Array(nn).fill([1, 0, 0, 0]).flat(), 4));
  nail.setIndex(flip(data.nail.index.slice()));
  nail.computeVertexNormals();
  return { skin, nail };
}

// ---------- 皮肤材质 ----------
const SKIN_GLSL = `
varying vec3 vBind; varying vec4 vDet;
float hash31(vec3 p){ p = fract(p * vec3(.1031,.1030,.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
vec3 hash33(vec3 p){ p = fract(p * vec3(.1031,.1030,.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float vnoise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(mix(hash31(i),hash31(i+vec3(1,0,0)),f.x),mix(hash31(i+vec3(0,1,0)),hash31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash31(i+vec3(0,0,1)),hash31(i+vec3(1,0,1)),f.x),mix(hash31(i+vec3(0,1,1)),hash31(i+vec3(1,1,1)),f.x),f.y),f.z); }
float cells(vec3 p){ vec3 i = floor(p), f = fract(p); float a = 8., b = 8.;
  for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)for(int z=-1;z<=1;z++){ vec3 g = vec3(x,y,z); vec3 r = g + hash33(i+g) - f; float d = dot(r,r); if(d<a){b=a;a=d;}else if(d<b)b=d; }
  return sqrt(b) - sqrt(a); }
float skinHeight(vec3 p, vec4 det, float fine){
  float h = (vnoise(p * 420.) - .5) * .00016;
  h += (vnoise(p * vec3(700., 700., 260.)) - .5) * .00011;
  if (fine > .01) h += (smoothstep(0., .34, cells(p * 1150.)) - 1.) * .000032 * fine;
  if (det.y > .02) {                                   // 指节横纹:沿手指方向一道道的褶
    float a = det.x + (vnoise(p * 190.) - .5) * 1.5 + (vnoise(p * 620.) - .5) * .5;
    float line = abs(fract(a / 1.5) - .5) * 1.5;
    float deep = .35 + 1.0 * hash31(vec3(floor(a / 1.5), 3., 7.));
    h -= exp(-line * line / .06) * .00017 * deep * det.y * (.5 + vnoise(p * 300. + 4.));
  }
  return h;
}
vec3 skinBump(vec3 pos, vec3 n, vec2 dh, float face){
  vec3 sx = dFdx(pos), sy = dFdy(pos); vec3 r1 = cross(sy, n), r2 = cross(n, sx);
  float d = dot(sx, r1) * face; vec3 g = sign(d) * (dh.x * r1 + dh.y * r2);
  return normalize(abs(d) * n - g);
}
`;

export function createSkinMaterial(tone) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: tone, vertexColors: true, roughness: 0.5, metalness: 0, specularIntensity: 0.75,
    sheen: 0.18, sheenRoughness: 0.55, sheenColor: new THREE.Color(1.0, 0.72, 0.58), envMapIntensity: 0.9,
  });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 aDetail; varying vec3 vBind; varying vec4 vDet;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBind = position; vDet = aDetail;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\n" + SKIN_GLSL)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        { float m1 = vnoise(vBind * 130.) - .5, m2 = vnoise(vBind * 520. + 9.) - .5;
          diffuseColor.rgb *= vec3(1. + m1 * .05, 1. - m1 * .11 + m2 * .05, 1. - m1 * .12 + m2 * .04);
          float a = vDet.x + (vnoise(vBind * 190.) - .5) * 1.5 + (vnoise(vBind * 620.) - .5) * .5; float ln = abs(fract(a / 1.5) - .5) * 1.5;
          diffuseColor.rgb *= 1. - exp(-ln * ln / .08) * vDet.y * vec3(.05, .11, .12); }`
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + (vnoise(vBind * 260.) - .5) * .16 - vDet.w * .05 + vDet.z * .08, .3, .9);`
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        { vec3 px = dFdx(vBind), py = dFdy(vBind); float fw = max(length(px), length(py));
          float fine = smoothstep(.00055, .00012, fw);
          float keep = smoothstep(.0016, .0004, fw);
          if (keep > .01) { float h0 = skinHeight(vBind, vDet, fine);
            vec2 dh = vec2(skinHeight(vBind + px, vDet + dFdx(vDet), fine) - h0, skinHeight(vBind + py, vDet + dFdy(vDet), fine) - h0);
            normal = skinBump(-vViewPosition, normal, dh * keep, faceDirection); } }`
      )
      .replace(
        "#include <lights_physical_pars_fragment>",
        // 次表面散射近似:红光在明暗交界处绕得更远
        THREE.ShaderChunk.lights_physical_pars_fragment.replace(
          "reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );",
          `vec3 sssW = vec3(.42, .17, .1);
           vec3 sssL = clamp((vec3(dot(geometryNormal, directLight.direction)) + sssW) / (1. + sssW), 0., 1.);
           reflectedLight.directDiffuse += directLight.color * mix(sssL, sssL * sssL, .35) * BRDF_Lambert( material.diffuseColor );`
        )
      );
  };
  return mat;
}

const nailMaterial = () =>
  new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.3, clearcoat: 0.55, clearcoatRoughness: 0.18, specularIntensity: 0.8, side: THREE.DoubleSide });

// ---------- 礼服袖 ----------
function weaveTexture(scale, contrast) {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const x = c.getContext("2d");
  for (let i = 0; i < 64; i++) {
    for (let j = 0; j < 64; j++) {
      const v = 128 + contrast * (((i + j) & 7) < 4 ? 1 : -1) * (0.7 + 0.3 * Math.sin(i * 1.7 + j * 0.9)) + (Math.random() - 0.5) * contrast * 0.8;
      x.fillStyle = `rgb(${v},${v},${v})`;
      x.fillRect(i, j, 1, 1);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(scale, scale);
  t.anisotropy = 8;
  return t;
}

const noise2 = (() => {
  const h = (x, y) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  return (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    return (h(ix, iy) * (1 - u) + h(ix + 1, iy) * u) * (1 - v) + (h(ix, iy + 1) * (1 - u) + h(ix + 1, iy + 1) * u) * v - 0.5;
  };
})();

// 沿 +z(手腕 → 手肘)放样的袖筒。profile: [{ z, rx, ry, y, wrinkle }]
function sleeveGeometry(profile, seed, segments = 72) {
  const pos = [], uv = [], idx = [];
  profile.forEach((s, i) => {
    for (let k = 0; k <= segments; k++) {
      const a = (k / segments) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const nx = ca * 1.6 + seed, ny = sa * 1.6;
      // 斜向褶皱 + 较大的起伏
      const w = s.wrinkle * (noise2(nx * 1.4 + s.z * 34 + ny * 0.8, ny * 1.3 + s.z * 9) * 1.5 + noise2(nx * 3.1 - s.z * 60, ny * 3 + s.z * 22) * 0.6);
      pos.push((s.rx + w) * ca, (s.ry + w) * sa + s.y, s.z);
      uv.push(k / segments * 4, s.z * 16);
    }
    if (i) for (let k = 0; k < segments; k++) {
      const p = (i - 1) * (segments + 1) + k, q = p + segments + 1;
      idx.push(p, p + 1, q, p + 1, q + 1, q);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // 接缝处法线对齐
  const n = g.attributes.normal;
  for (let i = 0; i < profile.length; i++) {
    const a = i * (segments + 1), b = a + segments;
    const v = new THREE.Vector3(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
    n.setXYZ(a, v.x, v.y, v.z);
    n.setXYZ(b, v.x, v.y, v.z);
  }
  return g;
}

let sleeveMats = null;
function sleeveMaterials() {
  if (sleeveMats) return sleeveMats;
  const fade = (mat) => {
    // 袖子在手肘处溶解消失,从侧面看不会露出断口
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying float vArm;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvArm = position.z;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vArm;")
        .replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>
          { float dth = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))); if (smoothstep(.27, .36, vArm) > dth) discard; }`);
    };
    return mat;
  };
  sleeveMats = {
    jacket: fade(new THREE.MeshPhysicalMaterial({
      color: 0x0d0d11, roughness: 0.86, sheen: 0.55, sheenRoughness: 0.5, sheenColor: new THREE.Color(0x3a3a46),
      bumpMap: weaveTexture(9, 46), bumpScale: 0.7, side: THREE.DoubleSide,
    })),
    shirt: new THREE.MeshPhysicalMaterial({ color: 0xf2efe8, roughness: 0.78, sheen: 0.3, sheenColor: new THREE.Color(0xffffff), bumpMap: weaveTexture(14, 26), bumpScale: 0.35, side: THREE.DoubleSide }),
    gold: new THREE.MeshStandardMaterial({ color: 0xe0b65a, metalness: 1, roughness: 0.2 }),
    onyx: new THREE.MeshPhysicalMaterial({ color: 0x060608, roughness: 0.12, clearcoat: 1 }),
    button: new THREE.MeshPhysicalMaterial({ color: 0x0b0b0d, roughness: 0.35, clearcoat: 0.6 }),
  };
  return sleeveMats;
}

function createSleeve(side) {
  const mats = sleeveMaterials();
  const g = new THREE.Group();
  const add = (geo, mat) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
    return m;
  };
  // 衬衫袖口:内侧 → 圆润的前缘 → 外侧
  const Y = -0.004;
  add(sleeveGeometry([
    { z: 0.05, rx: 0.0335, ry: 0.0262, y: Y, wrinkle: 0 },
    { z: 0.012, rx: 0.0345, ry: 0.0272, y: Y, wrinkle: 0.0006 },
    { z: 0.0095, rx: 0.0349, ry: 0.0276, y: Y, wrinkle: 0.0006 },
    { z: 0.0088, rx: 0.0356, ry: 0.0283, y: Y, wrinkle: 0.0006 },
    { z: 0.0095, rx: 0.0363, ry: 0.029, y: Y, wrinkle: 0.0006 },
    { z: 0.012, rx: 0.0366, ry: 0.0293, y: Y, wrinkle: 0.0006 },
    { z: 0.03, rx: 0.0372, ry: 0.0299, y: Y, wrinkle: 0.0012 },
    { z: 0.06, rx: 0.0375, ry: 0.0302, y: Y, wrinkle: 0.0012 },
  ], side * 3.1), mats.shirt);
  // 外套袖
  const prof = [
    { z: 0.06, rx: 0.0378, ry: 0.0306, y: Y, wrinkle: 0 },
    { z: 0.028, rx: 0.0392, ry: 0.032, y: Y, wrinkle: 0.0008 },
    { z: 0.0245, rx: 0.0398, ry: 0.0326, y: Y, wrinkle: 0.0008 },
    { z: 0.0236, rx: 0.0408, ry: 0.0336, y: Y, wrinkle: 0.0008 },
    { z: 0.0245, rx: 0.0418, ry: 0.0346, y: Y, wrinkle: 0.0008 },
    { z: 0.028, rx: 0.0423, ry: 0.0351, y: Y, wrinkle: 0.001 },
  ];
  for (let i = 1; i <= 64; i++) {
    const t = i / 64;
    prof.push({ z: 0.028 + t * 0.34, rx: 0.0423 + 0.0135 * t, ry: 0.0351 + 0.0165 * t, y: Y - 0.004 * t, wrinkle: 0.0012 + 0.0052 * Math.pow(t, 0.7) });
  }
  add(sleeveGeometry(prof, side * 7.7 + 20), mats.jacket);
  // 袖扣(小指一侧)
  const link = new THREE.Group();
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.0048, 0.0052, 0.0022, 28), mats.gold);
  const stone = new THREE.Mesh(new THREE.SphereGeometry(0.0036, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), mats.onyx);
  stone.scale.y = 0.4;
  stone.position.y = 0.0011;
  link.add(disc, stone);
  link.rotation.z = -side * (Math.PI / 2 - 0.5);
  link.position.set(side * 0.0335, 0.0125, 0.0168);
  link.scale.setScalar(0.92);
  g.add(link);
  // 外套袖上的三粒装饰扣
  for (let i = 0; i < 3; i++) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.0052, 18, 10), mats.button);
    b.scale.set(1, 0.42, 1);
    b.rotation.z = -side * (Math.PI / 2 - 0.35);
    b.position.set(side * (0.0409 + i * 0.0006), 0.0105, 0.042 + i * 0.0135);
    g.add(b);
  }
  return g;
}

// ---------- 对外:造出左右两只手 ----------
export async function createHandMeshes({ tone }) {
  const data = buildRightHand(await loadBase());
  const skinMat = createSkinMaterial(tone);
  const nailMat = nailMaterial();
  const hands = [-1, 1].map((side) => {
    const { skin, nail } = toGeometries(data, side);
    const root = new THREE.Group(); // 原点 = 腕关节
    const m = (v) => new THREE.Vector3(v.x * side, v.y, v.z);
    const bones = data.boneNames.map((n) => {
      const b = new THREE.Bone();
      b.name = n;
      b.position.copy(m(data.joints[n]));
      root.add(b);
      return b;
    });
    const inverses = bones.map((b) => new THREE.Matrix4().makeTranslation(-b.position.x, -b.position.y, -b.position.z));
    const skeleton = new THREE.Skeleton(bones, inverses);
    const meshes = [[skin, skinMat], [nail, nailMat]].map(([geo, mat]) => {
      const mesh = new THREE.SkinnedMesh(geo, mat);
      mesh.bind(skeleton, new THREE.Matrix4());
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = true;
      root.add(mesh);
      return mesh;
    });
    meshes[1].castShadow = false;
    const fingers = data.fingers.map((fg) => ({
      ids: fg.chain.map((n) => data.boneId[n]),
      joints: fg.chain.map((n) => m(data.joints[n])),
      ups: fg.chain.map((n) => m(data.ups[n])),
      axis: m(fg.axis),
      padLen: fg.end - fg.padBack, // 远端关节 → 指腹接触球心
      padRadius: fg.padRadius,
    }));
    return { side, root, bones, meshes, fingers, sleeve: createSleeve(side) };
  });
  return { hands, skinMat };
}
