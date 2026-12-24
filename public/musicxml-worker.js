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

self.onmessage = ({ data }) => {
  const { id, xmlText, mxlBuffer, previewMeasureLimit } = data;
  try {
    const fullXmlText = mxlBuffer ? decodeMxl(mxlBuffer) : xmlText;
    if (!fullXmlText) throw new Error("未读取到 MusicXML 内容");
    const parsed = parseNotes(fullXmlText);
    const preview = createPreview(fullXmlText, previewMeasureLimit);
    self.postMessage({ id, ok: true, fullXmlText, parsed, ...preview });
  } catch (error) {
    self.postMessage({ id, ok: false, error: error.message || String(error) });
  }
};
