// 演奏者的手:外形与材质。
// 手模是 Blender Studio 的写实右手(CC0),骨架、权重和贴图来自 OpenPiano / 3d-synthesia(MIT),
// 由 tools/build_pianist.mjs 打包成 vendor/pianist/hand.bin;左手是右手的镜像。礼服袖是这里自己做的。
// 手的局部坐标(右手,掌心朝下,毫米):x 向小指,y 向手背,z 指向手腕;原点在腕关节。

import * as THREE from "three";

const BASE = new URL("../vendor/pianist/", import.meta.url).href;
const BONES = 17; // 手掌 + 五指各三节 + 前臂
const COVER = 34; // 袖口以内的皮肤(毫米)不画,免得从布料里戳出来

async function loadGeometry() {
  const res = await fetch(BASE + "hand.bin");
  if (!res.ok || !res.body) throw new Error("手部模型加载失败");
  const data = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  const [count, size] = new Uint32Array(data, 0, 2);
  let at = 8;
  const take = (Type, length) => {
    const a = new Type(data, at, length);
    at += Math.ceil(a.byteLength / 4) * 4;
    return a;
  };
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(take(Int16Array, count * 3), (v) => v / 128), 3));
  g.setAttribute("normal", new THREE.BufferAttribute(take(Int8Array, count * 4), 4, true));
  g.setAttribute("aJoint", new THREE.BufferAttribute(take(Uint8Array, count * 4), 4));
  g.setAttribute("aWeight", new THREE.BufferAttribute(take(Uint8Array, count * 4), 4, true));
  g.setAttribute("aSkin", new THREE.BufferAttribute(take(Uint8Array, count * 4), 4, true)); // 指甲、静脉、关节、手背
  g.setAttribute("uv", new THREE.BufferAttribute(take(Uint16Array, count * 2), 2, true));
  g.setIndex(new THREE.BufferAttribute(take(Uint16Array, size), 1));
  return g;
}

// ---------- 皮肤 ----------
// 每根骨头是一个对偶四元数(旋转 + 位移)。按权重混合它们,弯曲的指根才不会像拧毛巾一样塌下去。
const SKINNING = `
uniform vec4 uBones[${2 * BONES}];
attribute vec4 aJoint, aWeight;
vec3 dqRotate(vec4 q, vec3 p) { return p + 2. * cross(q.xyz, cross(q.xyz, p) + q.w * p); }
void dqSkin(out vec3 pos, out vec3 dir) {
  vec4 first = uBones[2 * int(aJoint.x)], q = vec4(0.), d = vec4(0.);
  for (int i = 0; i < 4; i++) {
    int j = 2 * int(aJoint[i]);
    float w = dot(first, uBones[j]) < 0. ? -aWeight[i] : aWeight[i]; // q 与 -q 是同一个旋转,走近的那边
    q += w * uBones[j];
    d += w * uBones[j + 1];
  }
  float s = inversesqrt(dot(q, q));
  q *= s; d *= s;
  pos = dqRotate(q, position) + 2. * (q.w * d.xyz - d.w * q.xyz + cross(q.xyz, d.xyz));
  dir = dqRotate(q, normal);
}
`;

async function loadMaps() {
  const loader = new THREE.TextureLoader();
  const load = async (name, color) => {
    const t = await loader.loadAsync(BASE + name);
    t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 8;
    return t;
  };
  const [map, normalMap, roughnessMap] = await Promise.all([load("skin-color.webp", true), load("skin-normal.webp"), load("skin-roughness.webp")]);
  return { map, normalMap, roughnessMap };
}

function skinMaterial(maps, bones, color) {
  const mat = new THREE.MeshPhysicalMaterial({
    ...maps, metalness: 0, roughness: 1, ior: 1.4, clearcoat: 1, clearcoatRoughness: 0.16, // 清漆只留在指甲上
    sheen: 0.1, sheenRoughness: 0.6, sheenColor: new THREE.Color(1.0, 0.72, 0.62), envMapIntensity: 0.9, side: THREE.DoubleSide,
  });
  mat.color = color; // 两只手共用一个肤色
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uBones = bones;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>\n${SKINNING}\nattribute vec4 aSkin; varying vec4 vSkin; varying float vArm;`)
      .replace("#include <beginnormal_vertex>", "vec3 skinPos, objectNormal; dqSkin(skinPos, objectNormal); vSkin = aSkin; vArm = position.z;")
      .replace("#include <begin_vertex>", "vec3 transformed = skinPos;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec4 vSkin; varying float vArm; float nail;")
      .replace("#include <color_fragment>", `#include <color_fragment>
        if (vArm > ${COVER.toFixed(1)}) discard;
        nail = smoothstep(.29, .66, vSkin.x);
        diffuseColor.rgb *= mix(vec3(1.), vec3(1., .88, .86), .7 * vSkin.z * (1. - nail));   // 关节略红
        diffuseColor.rgb *= mix(vec3(1.), vec3(.93, .95, 1.), .7 * vSkin.y * vSkin.w);       // 手背静脉偏冷`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .3, nail);")
      .replace("#include <lights_physical_fragment>", "#include <lights_physical_fragment>\nmaterial.clearcoat *= nail;")
      .replace(
        "#include <lights_physical_pars_fragment>",
        // 次表面散射近似:红光在明暗交界处绕得更远
        THREE.ShaderChunk.lights_physical_pars_fragment.replace(
          "reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );",
          `vec3 sssW = vec3(.36, .15, .1);
           vec3 sssL = clamp((vec3(dot(geometryNormal, directLight.direction)) + sssW) / (1. + sssW), 0., 1.);
           reflectedLight.directDiffuse += directLight.color * mix(sssL, sssL * sssL, .35) * BRDF_Lambert( material.diffuseColor );`
        )
      );
  };
  mat.customProgramCacheKey = () => "pianist-skin";
  return mat;
}
// 投影也要跟着手指动
function shadowMaterial(bones) {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uBones = bones;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\n" + SKINNING)
      .replace("#include <begin_vertex>", "vec3 transformed, skinDir; dqSkin(transformed, skinDir);");
  };
  mat.customProgramCacheKey = () => "pianist-skin-depth";
  return mat;
}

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
  const Y = 0.0015; // 袖筒中心比腕关节略高,套住手腕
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
export async function createHandMeshes() {
  const [geometry, maps] = await Promise.all([loadGeometry(), loadMaps()]);
  const color = new THREE.Color(1, 1, 1);
  const rot = new THREE.Quaternion(), shift = new THREE.Quaternion();
  const hands = [-1, 1].map((side) => {
    const data = new Float32Array(BONES * 8);
    for (let i = 0; i < BONES; i++) data[i * 8 + 3] = 1;
    const bones = { value: data };
    const mesh = new THREE.Mesh(geometry, skinMaterial(maps, bones, color));
    mesh.customDepthMaterial = shadowMaterial(bones);
    mesh.scale.set(side * 0.001, 0.001, 0.001);
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    const sleeve = createSleeve(side);
    return {
      side, mesh, sleeve,
      /** pose:动作引擎解出的一只手(右手坐标系,毫米) */
      apply(pose) {
        pose.bones.forEach((bone, i) => {
          const e = bone.elements;
          rot.setFromRotationMatrix(bone).toArray(data, i * 8);
          shift.set(e[12] / 2, e[13] / 2, e[14] / 2, 0).multiply(rot).toArray(data, i * 8 + 4);
        });
        const { origin: o, armRotation: q } = pose;
        sleeve.position.set(o.x * side * 0.001, o.y * 0.001, o.z * 0.001);
        sleeve.quaternion.set(q.x, q.y * side, q.z * side, q.w);
      },
    };
  });
  return { hands, color };
}
