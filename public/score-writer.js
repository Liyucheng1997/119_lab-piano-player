// 小型记谱语言 → MusicXML(双手大谱表)。原创曲目(tools/originals)与 AI 作曲(ai/compose.js)共用。
//
// 每小节:{ r: "右手", l: "左手", tempo, words, dyn, wedge, pedal, section }
//   音符  E5:q   Bb4:e.   [C4,E4,G4]:h   r:q(休止)   g:Eb5(倚音)   E5:q~(与下一个同音相连)
//   时值  w h q e s t(全 二分 四分 八分 十六分 三十二分);加 . 为附点;加 3 为三连音(C5:e3 三个占一拍)
//   升降  # 或 s = 升,b = 降;( 与 ) 写在音符前后表示连线

export const DIV = 24; // 每四分音符的刻度(能被 3 整除,三连音才写得准)
const LEN = { w: 96, h: 48, q: 24, e: 12, s: 6, t: 3 };
const TYPE = { w: "whole", h: "half", q: "quarter", e: "eighth", s: "16th", t: "32nd" };
const BEAMS = { e: 1, s: 2, t: 3 };
const SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function parsePitch(text) {
  const m = /^([A-G])(##|#|♯|s|x|bb|b|♭)?(\d)$/.exec(text.trim());
  if (!m) throw new Error("无法识别的音高 " + text);
  const alter = { "##": 2, x: 2, "#": 1, "♯": 1, s: 1, b: -1, "♭": -1, bb: -2 }[m[2]] || 0;
  const pitch = { step: m[1], alter, octave: +m[3] };
  pitch.midi = (pitch.octave + 1) * 12 + SEMITONE[pitch.step] + alter;
  if (pitch.midi < 21 || pitch.midi > 108) throw new Error(text + " 超出钢琴音域");
  return pitch;
}

function parseToken(raw) {
  let tok = raw;
  const slurStart = tok.startsWith("(");
  if (slurStart) tok = tok.slice(1);
  const slurStop = tok.endsWith(")");
  if (slurStop) tok = tok.slice(0, -1);
  const tie = tok.endsWith("~");
  if (tie) tok = tok.slice(0, -1);
  if (tok.startsWith("g:")) return { grace: true, pitches: [parsePitch(tok.slice(2))], len: 0, kind: "e" };
  const m = /^(.+):([whqest])(3?)(\.?)$/.exec(tok);
  if (!m) throw new Error("无法识别的音符 " + raw);
  const pitches = m[1] === "r" ? [] : m[1].replace(/^\[|\]$/g, "").split(",").map(parsePitch);
  const len = (LEN[m[2]] * (m[4] ? 1.5 : 1) * (m[3] ? 2 : 3)) / 3;
  if (len % 1) throw new Error("不支持的时值 " + raw);
  // 同一个和弦里重复的音只留一个,从低到高排
  const seen = new Set();
  const unique = pitches.filter((p) => !seen.has(p.midi) && seen.add(p.midi)).sort((a, b) => a.midi - b.midi);
  return { pitches: unique, len, kind: m[2], dot: !!m[4], triplet: !!m[3], tie, slurStart, slurStop };
}

// 和弦里的逗号后可能带空格:先收紧再按空白切分
const split = (line) => String(line || "").replace(/\[([^\]]*)\]/g, (_, x) => `[${x.replace(/\s+/g, "")}]`).trim().split(/\s+/).filter(Boolean);
export const parseLine = (line) => split(line).map(parseToken);

const FILL = [["w", 96], ["h.", 72], ["h", 48], ["q.", 36], ["q", 24], ["e.", 18], ["e", 12], ["s.", 9], ["s", 6], ["t", 3]];
function fill(len) {
  const out = [];
  for (const [kind, n] of FILL) while (len >= n) {
    out.push(kind);
    len -= n;
  }
  return { kinds: out, rest: len };
}

/** 检查一只手的一小节。返回 { error, fixed }:error 为空表示没问题;fixed 是就地修好的写法 */
export function lintLine(line, full) {
  const problems = [];
  const kept = [];
  let pos = 0;
  for (const raw of split(line)) {
    let n;
    try {
      n = parseToken(raw);
    } catch (e) {
      problems.push(e.message);
      continue;
    }
    if (pos + n.len > full) {
      problems.push("时值超出小节");
      const { kinds } = fill(full - pos);
      if (kinds.length && !n.grace) kept.push(raw.replace(/:[whqest]3?\.?.*$/, ":" + kinds[0]));
      const added = kinds.length && !n.grace ? parseToken(kept[kept.length - 1]).len : 0;
      pos += added;
      break;
    }
    kept.push(raw);
    pos += n.len;
  }
  if (pos < full) {
    problems.push(`时值不足(差 ${(full - pos) / DIV} 拍)`);
    // 三连音写漏会留下除不尽的零头:整小节只好退掉三连音重算
    const { kinds, rest } = fill(full - pos);
    if (rest) return { error: problems.join(";"), fixed: fill(full).kinds.map((k) => "r:" + k).join(" ") };
    kinds.reverse().forEach((k) => kept.push("r:" + k));
  }
  return { error: problems.join(";"), fixed: kept.join(" ") };
}

export const measureLength = (piece) => (piece.beats * DIV * 4) / piece.beatType;

function assignBeams(notes, beat) {
  let pos = 0;
  let group = [];
  const flush = () => {
    if (group.length > 1) {
      group.forEach((n, i) => {
        n.beams = [];
        for (let lv = 1; lv <= BEAMS[n.kind]; lv++) {
          const prev = i > 0 && BEAMS[group[i - 1].kind] >= lv, next = i < group.length - 1 && BEAMS[group[i + 1].kind] >= lv;
          n.beams.push(prev && next ? "continue" : next ? "begin" : prev ? "end" : i > 0 ? "backward hook" : "forward hook");
        }
      });
    }
    group = [];
  };
  notes.forEach((n) => {
    if (n.grace) return;
    if (pos % beat === 0) flush();
    if (n.pitches.length && BEAMS[n.kind]) group.push(n);
    else flush();
    pos += n.len;
  });
  flush();
}

function assignTuplets(notes) {
  let run = [];
  let sum = 0;
  notes.filter((n) => !n.grace).forEach((n) => {
    if (!n.triplet) {
      run = [];
      sum = 0;
      return;
    }
    run.push(n);
    sum += n.len;
    if (sum % (LEN[run[0].kind] * 2) === 0) {
      if (run.length > 1) {
        run[0].tupletStart = true;
        n.tupletStop = true;
      }
      run = [];
      sum = 0;
    }
  });
}

// 整首曲子范围内理顺连音线与连线:起止必须成对,否则排版引擎会出错
function tidyLines(hand) {
  const flat = hand.flat().filter((n) => !n.grace);
  flat.forEach((n, i) => {
    const next = flat[i + 1];
    n.tieTo = n.tie && next ? new Set(n.pitches.filter((p) => next.pitches.some((x) => x.midi === p.midi)).map((p) => p.midi)) : new Set();
    n.tieFrom = i > 0 ? flat[i - 1].tieTo : new Set();
  });
  let open = null;
  flat.forEach((n) => {
    if (!n.pitches.length) n.slurStart = n.slurStop = false;
    if (n.slurStop) {
      if (open && open !== n) open = null;
      else n.slurStop = false;
    }
    if (n.slurStart) {
      if (open) open.slurStart = false;
      open = n;
    }
  });
  if (open) open.slurStart = false;
}

function writeVoice(notes, staff) {
  const out = [];
  notes.forEach((n) => {
    const list = n.pitches.length ? n.pitches : [null];
    list.forEach((p, i) => {
      const start = p && n.tieTo && n.tieTo.has(p.midi), stop = p && n.tieFrom && n.tieFrom.has(p.midi);
      const x = ["<note>"];
      if (n.grace) x.push('<grace slash="yes"/>');
      if (i > 0) x.push("<chord/>");
      x.push(p ? `<pitch><step>${p.step}</step>${p.alter ? `<alter>${p.alter}</alter>` : ""}<octave>${p.octave}</octave></pitch>` : "<rest/>");
      if (!n.grace) x.push(`<duration>${n.len}</duration>`);
      if (stop) x.push('<tie type="stop"/>');
      if (start) x.push('<tie type="start"/>');
      x.push(`<voice>${staff}</voice><type>${TYPE[n.kind]}</type>${n.dot ? "<dot/>" : ""}`);
      if (n.triplet) x.push("<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>");
      x.push(`<staff>${staff}</staff>`);
      if (i === 0 && n.beams) n.beams.forEach((b, lv) => x.push(`<beam number="${lv + 1}">${b}</beam>`));
      const marks = [];
      if (stop) marks.push('<tied type="stop"/>');
      if (start) marks.push('<tied type="start"/>');
      if (i === 0 && n.slurStop) marks.push(`<slur number="${staff}" type="stop"/>`);
      if (i === 0 && n.slurStart) marks.push(`<slur number="${staff}" type="start"/>`);
      if (i === 0 && n.tupletStart) marks.push('<tuplet type="start" bracket="no"/>');
      if (i === 0 && n.tupletStop) marks.push('<tuplet type="stop"/>');
      if (marks.length) x.push(`<notations>${marks.join("")}</notations>`);
      x.push("</note>");
      out.push(x.join(""));
    });
  });
  return out;
}

const direction = (inner, { place = "below", staff = 1, sound = "" } = {}) =>
  `<direction placement="${place}"><direction-type>${inner}</direction-type><staff>${staff}</staff>${sound}</direction>`;

/** piece: { title, composer, fifths, beats, beatType, beatLen(以四分音符计), pedal, measures } */
export function toMusicXML(piece) {
  const full = measureLength(piece);
  const parsed = piece.measures.map((m, i) =>
    [m.r, m.l].map((line, h) => {
      let notes;
      try {
        notes = parseLine(line);
      } catch (e) {
        throw new Error(`《${piece.title}》第 ${i + 1} 小节${h ? "左" : "右"}手:${e.message}`);
      }
      const sum = notes.reduce((s, n) => s + n.len, 0);
      if (sum !== full) throw new Error(`《${piece.title}》第 ${i + 1} 小节${h ? "左" : "右"}手时值 ${sum / DIV} 拍 ≠ ${full / DIV} 拍`);
      assignBeams(notes, (piece.beatLen || 1) * DIV);
      assignTuplets(notes);
      return notes;
    })
  );
  [0, 1].forEach((h) => tidyLines(parsed.map((m) => m[h])));

  const body = piece.measures.map((m, i) => {
    const hands = parsed[i];
    const x = [`<measure number="${i + 1}">`];
    if (i === 0) {
      x.push(`<attributes><divisions>${DIV}</divisions><key><fifths>${piece.fifths}</fifths></key><time><beats>${piece.beats}</beats><beat-type>${piece.beatType}</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>`);
    }
    if (m.tempo) {
      const compound = piece.beatType === 8 && piece.beats % 3 === 0;
      const unit = compound ? "<beat-unit>quarter</beat-unit><beat-unit-dot/>" : "<beat-unit>quarter</beat-unit>";
      const quarterBpm = compound ? m.tempo * 1.5 : m.tempo;
      // 渐快渐慢只改速度,不在谱面上重复印节拍器记号
      x.push(m.quietTempo ? `<sound tempo="${quarterBpm}"/>` : direction(`<metronome>${unit}<per-minute>${m.tempo}</per-minute></metronome>`, { place: "above", sound: `<sound tempo="${quarterBpm}"/>` }));
    }
    if (m.words) x.push(direction(`<words font-style="italic">${esc(m.words)}</words>`, { place: "above" }));
    if (m.dyn) x.push(direction(`<dynamics><${m.dyn}/></dynamics>`));
    if (m.wedge) x.push(direction(`<wedge type="${m.wedge}"/>`));
    x.push(...writeVoice(hands[0], 1));
    if (m.wedge) x.push(direction('<wedge type="stop"/>'));
    x.push(`<backup><duration>${full}</duration></backup>`);
    // 踏板:pedal = 每小节换踏板的次数(平均分配),写在左手声部里
    const pedals = m.pedal === undefined ? piece.pedal || 0 : m.pedal;
    const left = hands[1];
    const cuts = pedals ? Array.from({ length: pedals }, (_, k) => (k * full) / pedals) : [];
    let pos = 0, start = 0, down = false;
    left.forEach((n, k) => {
      if (cuts.includes(pos) && !n.grace && !down) {
        x.push(...writeVoice(left.slice(start, k), 2));
        start = k;
        down = true;
        x.push(direction('<pedal type="start" line="no" sign="yes"/>', { staff: 2 }));
      }
      pos += n.len;
      if (down && !n.grace && (cuts.includes(pos) || pos === full)) {
        x.push(...writeVoice(left.slice(start, k + 1), 2));
        start = k + 1;
        down = false;
        x.push(direction('<pedal type="stop" line="no" sign="yes"/>', { staff: 2 }));
      }
    });
    x.push(...writeVoice(left.slice(start), 2));
    if (i === piece.measures.length - 1) x.push('<barline location="right"><bar-style>light-heavy</bar-style></barline>');
    else if (piece.measures[i + 1].section) x.push('<barline location="right"><bar-style>light-light</bar-style></barline>');
    x.push("</measure>");
    return x.join("\n");
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
<work><work-title>${esc(piece.title)}</work-title></work>
<identification><creator type="composer">${esc(piece.composer)}</creator></identification>
<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
<part id="P1">
${body.join("\n")}
</part>
</score-partwise>
`;
}

// 给一小节的首尾音加上连线
export function slur(line) {
  const t = split(line);
  const real = t.map((x, i) => (x.startsWith("r:") || x.startsWith("g:") ? -1 : i)).filter((i) => i >= 0);
  if (real.length < 2) return line;
  t[real[0]] = "(" + t[real[0]];
  t[real[real.length - 1]] += ")";
  return t.join(" ");
}
