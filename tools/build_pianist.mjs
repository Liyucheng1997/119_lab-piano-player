// 生成 public/vendor/pianist/:演奏者的双手(动作引擎、指法、手模)。
// 来源:
//   OpenPiano      https://github.com/qiao/openpiano       e868211014a4e4963b6491fc2f164488f46d2d39  代码 MIT,手模 CC0
//   3d-synthesia   https://github.com/AabhasK/3d-synthesia eb07fc3                                  代码与皮肤贴图 MIT
// 用法:node tools/build_pianist.mjs <openpiano 目录> <3d-synthesia 目录>
// 改了 grand-piano.js 的琴键尺寸后要重新生成:手指落点按这里的 KEYS 标定。

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const [engine, synthesia] = process.argv.slice(2).map((p) => path.resolve(p));
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "../public/vendor/pianist");

// ---------- 琴键:换成这架琴的尺寸(毫米,原点在键盘正中的白键前沿) ----------
const { keyPos, WHITE_KEY } = await import("../public/hall/keys.js");
const mm = (m) => keyPos(m) * WHITE_KEY * 1000;
const black = (m) => [1, 3, 6, 8, 10].includes(m % 12);
const W = WHITE_KEY * 500 - 0.45, B = 6.4;
const r = (v) => Math.round(v * 100) / 100;
const KEYS = Array.from({ length: 88 }, (_, i) => {
  const m = 21 + i, x = mm(m);
  if (black(m)) return { pitch: m, black: true, x: r(x), stem: [r(x - B), r(x + B)] };
  const l = m > 21 && black(m - 1) ? mm(m - 1) + B + 0.8 : x - W, h = m < 108 && black(m + 1) ? mm(m + 1) - B - 0.8 : x + W;
  return { pitch: m, black: false, x: r(x), stem: [r(l), r(h)] };
});

const swap = (text, from, to) => {
  if (text.split(from).length !== 2) throw new Error("源码变了,找不到:" + from);
  return text.replace(from, to);
};
const plugin = {
  name: "pianist",
  setup(b) {
    b.onResolve({ filter: /^@engine\// }, (a) => b.resolve(a.path.replace("@engine", engine), { resolveDir: here, kind: a.kind }));
    b.onResolve({ filter: /^@synthesia\// }, (a) => b.resolve(a.path.replace("@synthesia", synthesia), { resolveDir: here, kind: a.kind }));
    b.onResolve({ filter: /^(\.\.\/)+engine\// }, (a) => b.resolve(engine + "/" + a.path.replace(/^(\.\.\/)+engine\//, ""), { resolveDir: here, kind: a.kind }));
    // 3d-synthesia 的 action.ts 是引擎那份的副本;统一用引擎的
    b.onResolve({ filter: /stage\/motion\/action$/ }, () => b.resolve(engine + "/packages/motion/src/action", { resolveDir: here, kind: "import-statement" }));
    b.onLoad({ filter: /data[\\/]keys\.json$/ }, () => ({ contents: JSON.stringify(KEYS), loader: "json" }));
    b.onLoad({ filter: /motion[\\/]src[\\/]action\.ts$/ }, (a) => {
      let t = fs.readFileSync(a.path, "utf8");
      // 这架琴:白键前沿下沉 10.5 mm,支点在 500 mm 处,黑键高出 11.8 mm
      t = swap(t, "KEY_TRAVEL = 0.0454", "KEY_TRAVEL = 0.021");
      t = swap(t, "BALANCE = 222", "BALANCE = 500");
      t = swap(t, "(dark ? 12.5 : 0)", "(dark ? 11.8 : 0)");
      return { contents: t, loader: "ts" };
    });
    b.onLoad({ filter: /motion[\\/]src[\\/]performer\.ts$/ }, (a) => {
      // 小指(和食指)要够远处的键时,不让它自己横着掰出去,而是整只手转过去、挪过去。
      // 思路取自 3d-synthesia 的 performer.ts(MIT)
      const t = swap(fs.readFileSync(a.path, "utf8"), "  const anchors = []\n  for (const n of wrist.recent) {", `  let turn = 0
  for (const n of wrist.recent) {
    if (n.finger !== 5 && n.finger !== 2) continue
    const dt = Math.max(n.down - t, t - n.leave, 0)
    if (dt > 0.26) continue
    const knuckle = digits[n.finger - 1].joints[0].clone().applyQuaternion(q).add(origin)
    const angle = Math.atan2(n.x * part.side - knuckle.x, Math.max(20, knuckle.z - n.touchZ)) + wrist.yaw
    const over = (n.finger === 5 ? Math.max(0, angle - 0.42) : Math.min(0, angle + 0.4)) * smoother(1 - dt / 0.26)
    if (Math.abs(over) > Math.abs(turn)) turn = over
  }
  turn = limit(turn, -0.6, 0.8)
  wrist.yaw -= 0.45 * turn
  origin.x += 30 * turn
  origin.z += 34 * Math.abs(turn)
  q.setFromEuler(new Euler(wrist.pitch, wrist.yaw, wrist.roll, 'YXZ'))
  const anchors = []
  for (const n of wrist.recent) {`);
      return { contents: t, loader: "ts" };
    });
  },
};
fs.mkdirSync(out, { recursive: true });
for (const name of ["motion", "fingering"]) {
  await build({
    entryPoints: [path.join(here, "pianist", name + ".ts")], outfile: path.join(out, name + ".js"), bundle: true, format: "esm", target: "es2022",
    external: ["three"], plugins: [plugin], legalComments: "none", minify: true, tsconfigRaw: {}, logLevel: "error",
    banner: { js: "// OpenPiano (c) 2026 OpenPiano Contributors, 3d-synthesia (c) 2026 3d-synthesia contributors. MIT License, see LICENSE.txt.\n// 由 tools/build_pianist.mjs 生成,不要手改。" },
  });
}

// ---------- 手模:展开贴图坐标、放松手腕权重、压缩成一个文件 ----------
{
  const raw = zlib.gunzipSync(fs.readFileSync(engine + "/public/stage/hand.dat"));
  const data = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length);
  const [n] = new Uint32Array(data, 0, 2);
  const pos = new Float32Array(data, 8, n * 3), nor = new Float32Array(data, 8 + 12 * n, n * 3);
  const joint = new Uint8Array(data, 8 + 24 * n, n * 4), weight = new Float32Array(data, 8 + 28 * n, n * 4), skin = new Uint8Array(data, 8 + 44 * n, n * 4);
  // 手腕的弯折摊开到腕骨和前臂,内侧不会挤出一道褶(取自 3d-synthesia 的 relaxWrist)
  const ARM = 16, ease = (x) => ((x = Math.min(1, Math.max(0, x))), x * x * (3 - 2 * x));
  for (let i = 0; i < n; i++) {
    const z = pos[3 * i + 2];
    if (z < -46) continue;
    const arm = ease((z + 46) / 88);
    let slot = -1, least = 0, others = 0;
    for (let c = 0; c < 4; c++) {
      if (joint[4 * i + c] === ARM && weight[4 * i + c] > 0) slot = c;
      else others += weight[4 * i + c];
      if (weight[4 * i + c] < weight[4 * i + least]) least = c;
    }
    if (slot < 0) {
      slot = least;
      others -= weight[4 * i + slot];
      joint[4 * i + slot] = ARM;
    }
    if (others < 1e-4) {
      const c = (slot + 1) % 4;
      joint[4 * i + c] = 0;
      weight[4 * i + c] = others = 1;
    }
    for (let c = 0; c < 4; c++) weight[4 * i + c] *= (1 - arm) / others;
    weight[4 * i + slot] = arm;
  }
  let lay = fs.readFileSync(synthesia + "/public/hand/hand-uv.bin");
  if (lay[0] === 0x1f && lay[1] === 0x8b) lay = zlib.gunzipSync(lay);
  const lb = lay.buffer.slice(lay.byteOffset, lay.byteOffset + lay.length);
  const [count, size] = new Uint32Array(lb, 0, 2);
  const source = new Uint16Array(lb, 8, count), uv = new Float32Array(lb.slice(8 + 2 * count, 8 + 10 * count)), index = new Uint16Array(lb, 8 + 10 * count, size);
  // 位置 1/128 mm,法线 int8,权重 uint8,贴图坐标 uint16
  const P = new Int16Array(count * 3), N = new Int8Array(count * 4), J = new Uint8Array(count * 4), G = new Uint8Array(count * 4), S = new Uint8Array(count * 4), U = new Uint16Array(count * 2);
  for (let v = 0; v < count; v++) {
    const s = source[v];
    for (let k = 0; k < 3; k++) {
      P[3 * v + k] = Math.round(pos[3 * s + k] * 128);
      N[4 * v + k] = Math.round(nor[3 * s + k] * 127);
    }
    for (let k = 0; k < 4; k++) {
      J[4 * v + k] = joint[4 * s + k];
      G[4 * v + k] = Math.round(weight[4 * s + k] * 255);
      S[4 * v + k] = skin[4 * s + k];
    }
    U[2 * v] = Math.round(Math.min(1, Math.max(0, uv[2 * v])) * 65535);
    U[2 * v + 1] = Math.round(Math.min(1, Math.max(0, uv[2 * v + 1])) * 65535);
  }
  const pad = (b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
  const body = Buffer.concat([new Uint32Array([count, size]), P, N, J, G, S, U, index].map((a) => pad(Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
  fs.writeFileSync(path.join(out, "hand.bin"), zlib.gzipSync(body, { level: 9 }));
  let zmax = -1e9, zmin = 1e9;
  for (let i = 2; i < pos.length; i += 3) (zmax = Math.max(zmax, pos[i])), (zmin = Math.min(zmin, pos[i]));
  console.log("手模", count, "顶点", size / 3, "面 z", zmin, zmax);
  for (const z of [0, 10, 20, 30, 40, 50]) {
    let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
    for (let i = 0; i < n; i++) if (Math.abs(pos[3 * i + 2] - z) < 3) (a = Math.min(a, pos[3 * i])), (b = Math.max(b, pos[3 * i])), (c = Math.min(c, pos[3 * i + 1])), (d = Math.max(d, pos[3 * i + 1]));
    console.log("腕部截面 z", z, "x", a.toFixed(1), b.toFixed(1), "y", c.toFixed(1), d.toFixed(1));
  }
}
for (const f of ["skin-color.webp", "skin-normal.webp", "skin-roughness.webp"]) fs.copyFileSync(synthesia + "/public/hand/" + f, path.join(out, f));
fs.writeFileSync(path.join(out, "LICENSE.txt"), [
  "motion.js, fingering.js",
  "  OpenPiano, https://github.com/qiao/openpiano (packages/motion, packages/fingering)",
  "  3d-synthesia, https://github.com/AabhasK/3d-synthesia (src/fingering, src/play/fingers.ts)",
  "  Changes: key sizes of this piano. The weights learned from the FürElise dataset (CC BY-NC 4.0) are NOT included.",
  "skin-*.webp, texture layout in hand.bin",
  "  3d-synthesia, https://github.com/AabhasK/3d-synthesia (public/hand)",
  "hand.bin",
  "  Hand - Realistic by Dan Ulrich, Blender Studio Human Base Meshes, CC0 1.0. Skeleton and weights by OpenPiano.",
  "", fs.readFileSync(engine + "/LICENSE", "utf8").trim(), "", "----", "", fs.readFileSync(synthesia + "/LICENSE", "utf8").trim(), "",
].join("\n"));
for (const f of fs.readdirSync(out)) console.log(f, (fs.statSync(path.join(out, f)).size / 1024).toFixed(0) + " KB");
