// MusicXML 解压、播放数据解析与预览截取都在 Worker 中执行。
// 某些浏览器的 Worker 没有 DOMParser，因此这里刻意只使用字符串扫描。

const STEP_SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const PART_RE = /<part\b[^>]*>[\s\S]*?<\/part\s*>/gi;
const MEASURE_RE = /<measure\b[^>]*>[\s\S]*?<\/measure\s*>/gi;

function midiName(midi) {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  return names[midi % 12] + (Math.floor(midi / 12) - 1);
}

function tagText(xml, tag) {
  const match = new RegExp(`<${tag}\\b[^>]*>\\s*([^<]*?)\\s*</${tag}\\s*>`, "i").exec(xml);
  return match ? match[1].trim() : null;
}

function hasTag(xml, tag) {
  return new RegExp(`<${tag}\\b`, "i").test(xml);
}

function soundTempo(xml) {
  const match = /<sound\b[^>]*\btempo\s*=\s*["']([^"']+)["'][^>]*>/i.exec(xml);
  return match ? Number.parseFloat(match[1]) : null;
}

const BEAT_UNIT_QUARTERS = { breve: 8, whole: 4, half: 2, quarter: 1, eighth: 0.5, "16th": 0.25, "32nd": 0.125 };
const EVENT_RE = /<note\b[^>]*>[\s\S]*?<\/note\s*>|<backup\b[^>]*>[\s\S]*?<\/backup\s*>|<forward\b[^>]*>[\s\S]*?<\/forward\s*>|<direction\b[^>]*>[\s\S]*?<\/direction\s*>|<sound\b[^>]*>/gi;
const GRACE_SEC = 0.085; // 每个倚音占用的时间(秒)

// 节拍器记号(♩= 96)换算成每分钟四分音符数;谱子没写 <sound tempo> 时用它兜底
function metronomeTempo(xml) {
  const block = /<metronome\b[^>]*>([\s\S]*?)<\/metronome\s*>/i.exec(xml);
  if (!block) return null;
  const unit = BEAT_UNIT_QUARTERS[(tagText(block[1], "beat-unit") || "").toLowerCase()];
  const perMinute = Number.parseFloat(tagText(block[1], "per-minute"));
  if (!unit || !(perMinute > 0)) return null;
  return perMinute * unit * (hasTag(block[1], "beat-unit-dot") ? 1.5 : 1);
}

// 速度表:把「四分音符位置」换算成秒。变速按段累加,不能直接用当前速度去乘绝对位置。
function buildTempoMap(marks) {
  const byPos = new Map();
  marks.forEach((m) => {
    if (!byPos.has(m.q)) byPos.set(m.q, m.bpm); // 多个声部重复写同一处速度时以第一个声部为准
  });
  const sorted = [...byPos].map(([q, bpm]) => ({ q, bpm })).sort((x, y) => x.q - y.q);
  if (!sorted.length) sorted.push({ q: 0, bpm: 100 });
  sorted[0].q = 0; // 第一个速度从头生效
  const map = [];
  sorted.forEach((m) => {
    const prev = map[map.length - 1];
    if (prev && prev.bpm === m.bpm) return;
    map.push({ q: m.q, bpm: m.bpm, sec: prev ? prev.sec + ((m.q - prev.q) * 60) / prev.bpm : 0 });
  });
  return map;
}

function quarterToSec(map, q) {
  let i = map.length - 1;
  while (i > 0 && map[i].q > q) i--;
  return map[i].sec + ((q - map[i].q) * 60) / map[i].bpm;
}

// 强弱记号 → 力度倍率(mf ≈ 1)。突强类(sf、sfz…)只管一个音,不改变整体音量
const DYNAMIC_LEVEL = { pppp: 0.36, ppp: 0.42, pp: 0.52, p: 0.66, mp: 0.82, mf: 0.96, f: 1.14, ff: 1.3, fff: 1.4, ffff: 1.4, fp: 0.66 };

// 返回 level(q):某位置的力度倍率;渐强渐弱在起止之间线性过渡,目标取其后最近的强弱记号
function buildDynamics(marks, wedges) {
  if (!marks.length && !wedges.length) return null;
  const points = marks.map((m) => ({ q: m.q, level: m.level }));
  points.sort((a, b) => a.q - b.q);
  const plain = (q) => {
    let v = 0.96;
    for (const p of points) {
      if (p.q > q + 1e-6) break;
      v = p.level;
    }
    return v;
  };
  const ramps = [];
  wedges.sort((a, b) => a.q - b.q).forEach((w) => {
    if (!(w.end > w.q)) return;
    const up = w.type === "crescendo";
    const prev = ramps[ramps.length - 1];
    // 上一个渐强刚结束、中间没有新记号:从它到达的音量接着走
    const from = prev && prev.end <= w.q + 1e-6 && !points.some((p) => p.q >= prev.end - 1e-6 && p.q <= w.q + 1e-6) ? prev.to : plain(w.q);
    const next = points.find((p) => p.q > w.q + 1e-6 && p.q <= w.end + 1.01);
    const to = next && next.level > from === up && next.level !== from ? next.level : Math.max(0.42, Math.min(1.4, from * (up ? 1.2 : 0.8)));
    ramps.push({ q: w.q, end: w.end, from, to });
  });
  return (q) => {
    let r = null;
    for (const x of ramps) if (x.q <= q + 1e-6) r = x;
    if (!r) return plain(q);
    if (q < r.end) return r.from + ((r.to - r.from) * (q - r.q)) / (r.end - r.q);
    const later = points.some((p) => p.q > r.q + 1e-6 && p.q <= q + 1e-6); // 渐变之后又出现新记号
    return later ? plain(q) : r.to;
  };
}

const ACCIDENTAL = { "-2": "bb", "-1": "b", 0: "", 1: "#", 2: "x" };
const decodeEntities = (t) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const HARMONY_KIND = {
  major: "", minor: "m", dominant: "7", "major-seventh": "maj7", "minor-seventh": "m7", diminished: "dim", augmented: "aug",
  "half-diminished": "m7b5", "diminished-seventh": "dim7", "suspended-fourth": "sus4", "suspended-second": "sus2", "major-sixth": "6", "minor-sixth": "m6", "dominant-ninth": "9",
};

// 一个小节里的文字性信息:调号、拍号、表情术语、和弦标记(给 AI 赏析读谱用)
function readMarks(measure) {
  const marks = {};
  const key = /<key\b[^>]*>([\s\S]*?)<\/key\s*>/i.exec(measure);
  if (key && tagText(key[1], "fifths") !== null) {
    marks.fifths = Number.parseInt(tagText(key[1], "fifths"), 10) || 0;
    const mode = tagText(key[1], "mode");
    if (mode) marks.mode = mode;
  }
  const time = /<time\b[^>]*>([\s\S]*?)<\/time\s*>/i.exec(measure);
  if (time && tagText(time[1], "beats")) marks.time = tagText(time[1], "beats") + "/" + tagText(time[1], "beat-type");
  const words = [...measure.matchAll(/<words\b[^>]*>([^<]+)<\/words\s*>/gi)].map((m) => decodeEntities(m[1]).trim()).filter((t) => t && t.length < 60);
  if (words.length) marks.words = [...new Set(words)];
  const dynamics = [...measure.matchAll(/<dynamics\b[^>]*>\s*<([a-z]+)/gi)].map((m) => m[1].toLowerCase()).filter((t) => t !== "other");
  if (dynamics.length) marks.dynamics = [...new Set(dynamics)];
  const chords = [...measure.matchAll(/<harmony\b[^>]*>([\s\S]*?)<\/harmony\s*>/gi)].map((m) => {
    const root = tagText(m[1], "root-step");
    if (!root) return null;
    const kind = tagText(m[1], "kind") || "major";
    return root + (ACCIDENTAL[Number.parseInt(tagText(m[1], "root-alter") || "0", 10)] || "") + (HARMONY_KIND[kind] === undefined ? "(" + kind + ")" : HARMONY_KIND[kind]);
  }).filter(Boolean);
  if (chords.length) marks.chords = chords;
  return marks;
}

function parseNotes(xmlText) {
  if (!/<score-(?:partwise|timewise)\b/i.test(xmlText)) {
    throw new Error("MusicXML 解析失败:不是合法的 MusicXML");
  }
  const parts = xmlText.match(PART_RE) || [];
  if (!parts.length) throw new Error("未找到 <part>,可能不是 MusicXML");

  // 第一遍:所有位置都用「四分音符数」记录,同时收集速度记号与踏板记号
  const raw = [];
  const soundMarks = [];
  const metronomeMarks = [];
  const pedalMarks = [];
  const dynamicMarks = [];
  const wedges = [];
  const measureStarts = []; // 第一声部每小节的起点
  const measureMarks = [];

  parts.forEach((part, partIndex) => {
    const measures = part.match(MEASURE_RE) || [];
    let divisions = 1;
    let measureStart = 0;
    const tieOpen = {};
    let openWedge = null;

    for (const measure of measures) {
      if (partIndex === 0) {
        measureStarts.push(measureStart);
        measureMarks.push(readMarks(measure));
      }
      const div = tagText(measure, "divisions");
      if (div) divisions = Number.parseFloat(div) || divisions;
      let cur = measureStart;
      let furthest = measureStart;
      let chordStart = measureStart;
      let graces = [];

      for (const event of measure.match(EVENT_RE) || []) {
        const type = /^<\s*([^\s/>]+)/i.exec(event)[1].toLowerCase();
        if (type === "direction" || type === "sound") {
          const bpm = soundTempo(event);
          if (bpm > 0) soundMarks.push({ q: cur, bpm });
          else if (type === "direction") {
            const metro = metronomeTempo(event);
            if (metro) metronomeMarks.push({ q: cur, bpm: metro });
          }
          for (const p of event.matchAll(/<pedal\b[^>]*\btype\s*=\s*["'](start|stop|change|resume|discontinue)["']/gi)) {
            pedalMarks.push({ q: cur, type: p[1].toLowerCase() });
          }
          const dyn = /<dynamics\b[^>]*>\s*<([a-z]+)/i.exec(event);
          if (dyn && DYNAMIC_LEVEL[dyn[1].toLowerCase()]) dynamicMarks.push({ q: cur, level: DYNAMIC_LEVEL[dyn[1].toLowerCase()] });
          const wedge = /<wedge\b[^>]*\btype\s*=\s*["'](crescendo|diminuendo|stop)["']/i.exec(event);
          if (wedge) {
            if (openWedge) {
              openWedge.end = cur;
              wedges.push(openWedge);
              openWedge = null;
            }
            if (wedge[1].toLowerCase() !== "stop") openWedge = { q: cur, type: wedge[1].toLowerCase() };
          }
          continue;
        }
        const dur = (Number.parseFloat(tagText(event, "duration") || "0") || 0) / divisions;
        if (type === "backup") {
          cur -= dur;
          continue;
        }
        if (type === "forward") {
          cur += dur;
          furthest = Math.max(furthest, cur);
          continue;
        }

        const isGrace = hasTag(event, "grace");
        const isChord = hasTag(event, "chord");
        const start = isChord ? chordStart : cur;
        if (!isChord) chordStart = cur;

        const pitch = hasTag(event, "rest") ? null : /<pitch\b[^>]*>([\s\S]*?)<\/pitch\s*>/i.exec(event);
        const step = pitch && tagText(pitch[1], "step");
        const octave = pitch && Number.parseInt(tagText(pitch[1], "octave"), 10);
        if (pitch && step in STEP_SEMITONE && Number.isFinite(octave)) {
          const alter = Math.round(Number.parseFloat(tagText(pitch[1], "alter") || "0")) || 0;
          const midi = (octave + 1) * 12 + STEP_SEMITONE[step] + alter;
          const ties = [...event.matchAll(/<tie\b[^>]*\btype\s*=\s*["']([^"']+)["'][^>]*>/gi)];
          const tieStart = ties.some((tie) => tie[1] === "start");
          const tieStop = ties.some((tie) => tie[1] === "stop");
          if (tieStop && tieOpen[midi]) {
            tieOpen[midi].endQ = Math.max(tieOpen[midi].endQ, start + dur);
            if (!tieStart) delete tieOpen[midi];
          } else {
            const fingering = Number.parseInt(tagText(event, "fingering"), 10);
            const note = {
              midi,
              spell: step + (ACCIDENTAL[alter] || "") + octave,
              startQ: start,
              endQ: start + dur,
              part: partIndex,
              staff: Number.parseInt(tagText(event, "staff"), 10) || 1,
              finger: fingering >= 1 && fingering <= 5 ? fingering : 0,
              graceFromEnd: 0,
            };
            raw.push(note);
            if (isGrace) {
              if (isChord && graces.length) graces[graces.length - 1].push(note);
              else graces.push([note]);
            } else {
              if (tieStart) tieOpen[midi] = note;
              if (!isChord && graces.length) {
                graces.forEach((group, i) => group.forEach((g) => (g.graceFromEnd = graces.length - i)));
                graces = [];
              }
            }
          }
        }
        if (!isChord && !isGrace) {
          cur += dur;
          furthest = Math.max(furthest, cur);
        }
      }
      // 小节末尾的倚音(颤音收尾)同样要占一点时间
      graces.forEach((group, i) => group.forEach((g) => (g.graceFromEnd = graces.length - i)));
      measureStart = furthest;
    }
  });

  // 第二遍:位置 → 秒
  const tempoMap = buildTempoMap(soundMarks.length ? soundMarks : metronomeMarks);
  const toSec = (q) => quarterToSec(tempoMap, q);
  const dynamics = buildDynamics(dynamicMarks, wedges);
  const notes = raw.map((n) => {
    const mainStart = Math.max(0, toSec(n.startQ));
    const start = n.graceFromEnd ? Math.max(0, mainStart - n.graceFromEnd * GRACE_SEC) : mainStart;
    const note = {
      midi: n.midi,
      name: midiName(n.midi),
      spell: n.spell,
      q: Math.round(n.startQ * 1000) / 1000, // 以四分音符计的位置与时值
      dq: Math.round((n.endQ - n.startQ) * 1000) / 1000,
      start,
      duration: n.graceFromEnd ? GRACE_SEC : Math.max(0, toSec(n.endQ) - mainStart),
      part: n.part,
      staff: n.staff,
    };
    if (dynamics) note.dyn = Math.round(dynamics(n.startQ) * 1000) / 1000;
    if (n.finger) note.fingerHint = n.finger;
    if (n.graceFromEnd) note.grace = true;
    return note;
  });
  notes.sort((a, b) => a.start - b.start);

  const pedals = [];
  let down = null;
  pedalMarks
    .map((p) => ({ t: toSec(p.q), type: p.type }))
    .sort((a, b) => a.t - b.t)
    .forEach((p) => {
      const lifts = p.type !== "start" && p.type !== "resume";
      const presses = p.type !== "stop" && p.type !== "discontinue";
      if (down !== null && (lifts || presses) && p.t > down) {
        pedals.push({ start: down, end: p.t });
        down = null;
      }
      if (presses) down = p.t;
      else down = null;
    });

  return {
    notes,
    totalDuration: notes.reduce((max, note) => Math.max(max, note.start + note.duration), 0),
    tempo: tempoMap[0].bpm,
    tempoMap,
    pedals,
    measures: measureStarts.map(toSec),
    measureQ: measureStarts,
    marks: measureMarks,
  };
}

function decodeMxl(arrayBuffer) {
  if (typeof fflate === "undefined") {
    importScripts("https://cdn.jsdelivr.net/npm/fflate@0.8.2/umd/index.js");
  }
  const files = fflate.unzipSync(new Uint8Array(arrayBuffer));
  const decoder = new TextDecoder("utf-8");
  let target = null;

  if (files["META-INF/container.xml"]) {
    const containerXml = decoder.decode(files["META-INF/container.xml"]);
    const rootfile = /<rootfile\b[^>]*\bfull-path\s*=\s*["']([^"']+)["'][^>]*>/i.exec(containerXml);
    if (rootfile && files[rootfile[1]]) target = rootfile[1];
  }
  if (!target) {
    target = Object.keys(files).find(
      (name) => !name.startsWith("META-INF/") && /\.(musicxml|xml)$/i.test(name)
    );
  }
  if (!target) throw new Error(".mxl 内未找到 MusicXML 文件");
  return decoder.decode(files[target]);
}

function createPreview(xmlText, maxMeasures) {
  const parts = xmlText.match(PART_RE) || [];
  const measureCount = parts.reduce(
    (max, part) => Math.max(max, (part.match(MEASURE_RE) || []).length),
    0
  );
  if (measureCount <= maxMeasures) return { xmlText, measureCount, isPreview: false };

  return {
    xmlText: xmlText.replace(PART_RE, (part) => {
      let index = 0;
      return part.replace(MEASURE_RE, (measure) => (++index <= maxMeasures ? measure : ""));
    }),
    measureCount,
    isPreview: true,
  };
}

// ---------- MIDI ----------
// 只有演奏数据、没有谱面的曲子:得到与 parseNotes 相同的结构,每个音另带真实力度 vel(0..1)
function parseMidi(arrayBuffer) {
  const buf = new Uint8Array(arrayBuffer);
  let p = 0;
  const need = (n) => {
    if (p + n > buf.length) throw new Error("MIDI 文件不完整");
  };
  const u32 = () => (need(4), ((buf[p++] << 24) | (buf[p++] << 16) | (buf[p++] << 8) | buf[p++]) >>> 0);
  const u16 = () => (need(2), (buf[p++] << 8) | buf[p++]);
  const vlq = () => {
    let v = 0, b;
    do {
      need(1);
      b = buf[p++];
      v = (v << 7) | (b & 0x7f);
    } while (b & 0x80);
    return v;
  };
  if (u32() !== 0x4d546864) throw new Error("这不是 MIDI 文件");
  const head = u32(), body = p;
  u16();
  const count = u16(), division = u16();
  if (!division || division & 0x8000) throw new Error("不支持这种 MIDI 时间格式");
  p = body + head;
  const raw = [], tempos = [], times = [], keysigs = [], pedalMarks = [], names = [];
  let lastTick = 0;
  for (let track = 0; track < count && p < buf.length; track++) {
    const tag = u32(), length = u32(), end = p + length;
    if (tag !== 0x4d54726b) {
      p = end;
      continue;
    }
    let tick = 0, status = 0;
    const open = new Map();
    while (p < Math.min(end, buf.length)) {
      tick += vlq();
      if (buf[p] & 0x80) status = buf[p++];
      if (status === 0xff || status === 0xf0 || status === 0xf7) {
        const type = status === 0xff ? buf[p++] : -1, length = vlq(), d = buf.subarray(p, p + length);
        p += length;
        if (type === 0x51 && length >= 3) tempos.push({ q: tick / division, bpm: 6e7 / ((d[0] << 16) | (d[1] << 8) | d[2]) });
        else if (type === 0x58 && length >= 2) times.push({ q: tick / division, beats: d[0] || 4, unit: 1 << d[1] });
        else if (type === 0x59 && length >= 2) keysigs.push({ q: tick / division, fifths: d[0] > 127 ? d[0] - 256 : d[0], mode: d[1] ? "minor" : "major" });
        else if (type === 0x03) names[track] = String.fromCharCode(...d);
        continue;
      }
      const type = status & 0xf0, channel = status & 0x0f;
      if (type === 0x90 || type === 0x80) {
        const midi = buf[p++], vel = buf[p++], key = channel * 128 + midi;
        if (channel === 9) continue; // 打击乐
        const before = open.get(key);
        if (before) {
          before.endQ = tick / division;
          open.delete(key);
        }
        if (type === 0x90 && vel > 0) {
          const note = { midi, vel: vel / 127, track, startQ: tick / division, endQ: null };
          open.set(key, note);
          raw.push(note);
        }
      } else if (type === 0xb0) {
        const controller = buf[p++], value = buf[p++];
        if (controller === 64) pedalMarks.push({ q: tick / division, on: value >= 64 });
      } else if (type === 0xa0 || type === 0xe0) p += 2;
      else if (type === 0xc0 || type === 0xd0) p += 1;
      else throw new Error("MIDI 数据损坏");
      lastTick = Math.max(lastTick, tick);
    }
    open.forEach((n) => (n.endQ = tick / division));
    p = end;
  }
  if (!raw.length) throw new Error("这个 MIDI 里没有音符");

  const tempoMap = buildTempoMap(tempos);
  const first = Math.min(...raw.map((n) => quarterToSec(tempoMap, n.startQ)));
  const skip = Math.max(0, first - 0.3); // 去掉文件开头的空白
  tempoMap.forEach((t) => (t.sec -= skip));
  const toSec = (q) => Math.max(0, quarterToSec(tempoMap, q));

  // 左右手:先看轨道名,再看两条轨道谁高谁低,都没有就按中央 C 分
  const pitch = new Map();
  raw.forEach((n) => {
    const s = pitch.get(n.track) || [0, 0];
    pitch.set(n.track, [s[0] + n.midi, s[1] + 1]);
  });
  const order = [...pitch].sort((a, b) => a[1][0] / a[1][1] - b[1][0] / b[1][1]).map(([t]) => t);
  const staffOf = (n) => {
    const name = names[n.track] || "";
    if (/left|links/i.test(name)) return 2;
    if (/right|rechts/i.test(name)) return 1;
    if (order.length === 2) return n.track === order[0] ? 2 : 1;
    return n.midi < 60 ? 2 : 1;
  };
  keysigs.sort((a, b) => a.q - b.q);
  const FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
  const flats = (keysigs[0]?.fifths || 0) < 0;
  const round = (v) => Math.round(v * 1000) / 1000;
  const notes = raw.map((n) => {
    const start = toSec(n.startQ), name = midiName(n.midi);
    return {
      midi: n.midi, name, spell: flats ? FLAT[n.midi % 12] + (Math.floor(n.midi / 12) - 1) : name,
      q: round(n.startQ), dq: round(n.endQ - n.startQ), start, duration: Math.max(0.03, toSec(n.endQ) - start), part: 0, staff: staffOf(n), vel: n.vel,
    };
  }).sort((a, b) => a.start - b.start);

  // 小节
  times.sort((a, b) => a.q - b.q);
  if (!times.length || times[0].q > 0) times.unshift({ q: 0, beats: 4, unit: 4 });
  const endQ = Math.max(...raw.map((n) => n.endQ)), measureQ = [], marks = [];
  for (let q = 0, i = 0; q < endQ - 1e-6 && measureQ.length < 5000; ) {
    while (i + 1 < times.length && times[i + 1].q <= q + 1e-6) i++;
    const mark = {};
    if (!measureQ.length || times[i].q === q) mark.time = `${times[i].beats}/${times[i].unit}`;
    const key = keysigs.find((k) => Math.abs(k.q - q) < 1e-6);
    if (key) Object.assign(mark, { fifths: key.fifths, mode: key.mode });
    measureQ.push(q);
    marks.push(mark);
    const next = q + (times[i].beats * 4) / times[i].unit;
    q = i + 1 < times.length && times[i + 1].q > q + 1e-6 ? Math.min(next, times[i + 1].q) : next;
  }
  const pedals = [];
  let down = null;
  pedalMarks.sort((a, b) => a.q - b.q).forEach((m) => {
    const t = toSec(m.q);
    if (m.on && down === null) down = t;
    else if (!m.on && down !== null) {
      if (t > down) pedals.push({ start: down, end: t });
      down = null;
    }
  });
  return {
    notes, totalDuration: notes.reduce((max, n) => Math.max(max, n.start + n.duration), 0),
    tempo: tempoMap[0].bpm, tempoMap, pedals, measures: measureQ.map(toSec), measureQ, marks,
  };
}

self.onmessage = ({ data }) => {
  const { id, xmlText, mxlBuffer, midiBuffer, previewMeasureLimit } = data;
  try {
    if (midiBuffer) return self.postMessage({ id, ok: true, fullXmlText: "", parsed: parseMidi(midiBuffer) });
    const fullXmlText = mxlBuffer ? decodeMxl(mxlBuffer) : xmlText;
    if (!fullXmlText) throw new Error("未读取到 MusicXML 内容");
    const parsed = parseNotes(fullXmlText);
    const preview = createPreview(fullXmlText, previewMeasureLimit);
    self.postMessage({ id, ok: true, fullXmlText, parsed, ...preview });
  } catch (error) {
    self.postMessage({ id, ok: false, error: error.message || String(error) });
  }
};
