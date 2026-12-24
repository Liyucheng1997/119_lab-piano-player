// 《打烊前的蓝调》:C 调 12 小节蓝调,布吉低音,12/8 拍写出摇摆感。
const P = (s) => {
  // 八个音 → 长短长短的摇摆低音
  const n = s.split(" ");
  return n.map((x, i) => x + (i % 2 ? ":e" : ":q")).join(" ");
};
const B = {
  C: P("C2 E2 G2 A2 Bb2 A2 G2 E2"),
  F: P("F2 A2 C3 D3 Eb3 D3 C3 A2"),
  G: P("G2 B2 D3 E3 F3 E3 D3 B2"),
  A: P("A2 Cs3 E3 Fs3 G3 Fs3 E3 Cs3"),
  Dm: P("D2 F2 A2 B2 C3 B2 A2 F2"),
  CA: P("C2 E2 G2 Bb2 A2 Cs3 E3 G3"),
  turn: P("D3 C3 A2 Ab2 G2 F2 D2 B1"),
};
const riff = "g:Eb5 E5:q G5:e C6:q A5:e G5:q. r:q E5:e";
const chorus1 = [
  [riff, "C"], ["G5:q E5:e C5:q. r:h.", "C"],
  [riff, "C"], ["G5:q Bb5:e A5:q G5:e E5:q C5:e r:q.", "C"],
  ["Eb5:q G5:e C6:q A5:e G5:q. r:q Eb5:e", "F"], ["G5:q Eb5:e C5:q. r:h.", "F"],
  [riff, "C"], ["G5:q Bb5:e A5:q G5:e E5:q. r:q.", "C"],
  ["D5:q F5:e G5:q B5:e D6:q B5:e G5:q F5:e", "G"], ["Eb5:q F5:e A5:q C6:e Eb6:q C6:e A5:q F5:e", "F"],
  ["g:Eb5 E5:q G5:e C6:q. g:Eb5 E5:q G5:e A5:q.", "C"], ["[F4,B4,D5]:q. r:q [F4,B4,D5]:e r:q. [F4,B4,D5]:q.", "G"],
];
const chorus2 = [
  ["C6:e Bb5:e G5:e F5:e Eb5:e C5:e Eb5:q C5:e r:q.", "C"], ["r:q. [E5,Bb5]:q [E5,Bb5]:e r:q [E5,Bb5]:e [E5,Bb5]:q.", "C"],
  ["G5:e Fs5:e F5:e Eb5:e C5:e Bb4:e C5:q Eb5:e E5:q.", "C"], ["r:q. [E5,Bb5]:q [E5,Bb5]:e r:q [E5,A5]:e [E5,G5]:q.", "C"],
  ["C6:e Bb5:e A5:e F5:e Eb5:e C5:e Eb5:q C5:e r:q.", "F"], ["r:q. [Eb5,A5]:q [Eb5,A5]:e r:q [Eb5,A5]:e [Eb5,A5]:q.", "F"],
  ["C5:e E5:e G5:e C6:e G5:e E5:e C5:e E5:e G5:e Bb5:q G5:e", "C"], ["A5:e G5:e E5:e Cs5:e E5:e G5:e A5:q. r:q.", "A"],
  ["D5:e F5:e A5:e C6:e A5:e F5:e D6:q C6:e A5:q F5:e", "Dm"], ["B5:e G5:e F5:e D5:e F5:e G5:e B5:q. r:q [F5,B5]:e", "G"],
  ["[E5,C6]:q. r:q [E5,C6]:e [G5,Cs6]:q. r:q.", "CA"], ["[F5,A5,C6]:q. r:q. [F5,G5,B5]:q. r:q.", "turn"],
];
const stop = "[C2,C3]:e r:q r:q. r:h.";
const chorus3 = [
  ["C5:e Eb5:e E5:e G5:e E5:e C5:e A4:q C5:e r:q.", stop], ["r:e C5:e Eb5:e E5:e G5:e A5:e Bb5:q A5:e G5:q.", stop],
  ["C6:e G5:e E5:e Bb5:e G5:e E5:e A5:e G5:e E5:e C5:q A4:e", stop], ["Bb4:e C5:e E5:e G5:e Bb5:e C6:e E6:q C6:e Bb5:q.", "[C2,C3]:e r:q r:q. [C2,C3]:q. [E2,E3]:q."],
  ["[A4,C5,Eb5]:q. r:q [A4,C5,Eb5]:e r:q. [A4,D5,F5]:q [A4,C5,Eb5]:e", "F"], ["r:q. [A4,C5,Eb5]:q [G4,Bb4,D5]:e [A4,C5,Eb5]:q. r:q.", "F"],
  ["[Bb4,E5,G5]:q. r:q [Bb4,E5,G5]:e r:q. [C5,F5,A5]:q [Bb4,E5,G5]:e", "C"], ["r:q. [Bb4,E5,G5]:q [A4,D5,F5]:e [Bb4,E5,G5]:q. r:q.", "C"],
  ["D5:e F5:e G5:e B5:e G5:e F5:e D6:e B5:e G5:e F5:q D5:e", "G"], ["C6:e A5:e F5:e Eb5:e F5:e A5:e C6:e Eb6:e C6:e A5:q F5:e", "F"],
  ["E6:q C6:e G5:q E5:e Eb5:q C5:e A4:q G4:e", "C"], ["[F4,B4,D5]:q. r:q. G4:e B4:e D5:e F5:e G5:e B5:e", "G"],
];
const shout = "r:q [Ds5,Fs5,B5]:e [E5,G5,C6]:q. r:q [Ds5,Fs5,B5]:e [E5,G5,C6]:q [E5,A5,C6]:e";
const chorus4 = [
  [shout, "C"], ["[E5,G5,C6]:q. r:q [E5,G5,Bb5]:e [E5,G5,Bb5]:q. r:q.", "C"],
  [shout, "C"], ["[E5,Bb5,C6]:q [E5,Bb5,C6]:e [E5,Bb5,C6]:q [E5,Bb5,C6]:e [E5,Bb5,C6]:q [E5,Bb5,C6]:e [E5,Bb5,C6]:q.", "C"],
  ["r:q [E5,Gs5,B5]:e [F5,A5,C6]:q. r:q [E5,Gs5,B5]:e [F5,A5,C6]:q [F5,A5,D6]:e", "F"], ["[F5,A5,C6]:q. r:q [F5,A5,Eb6]:e [F5,A5,Eb6]:q. r:q.", "F"],
  [shout, "C"], ["[G5,A5,Cs6]:q. r:q [G5,A5,Cs6]:e [G5,A5,E6]:q. r:q.", "A"],
  ["D6:e C6:e A5:e F5:e A5:e C6:e D6:q F6:e E6:q D6:e", "Dm"], ["B5:e D6:e F6:e D6:e B5:e G5:e F5:q G5:e B5:q D6:e", "G"],
  ["[E5,G5,C6]:q. r:q [E5,G5,C6]:e [G5,A5,Cs6]:q. r:q.", "CA"], ["[F5,A5,C6]:q. r:q. [F5,G5,B5]:q. r:q.", "turn"],
];
const m = (list, first, extra = {}) => list.map(([r, l], i) => ({ r, l: B[l] || l, ...(i === 0 && { section: 1, ...first }), ...(extra[i] || {}) }));

const measures = [
  { section: 1, tempo: 118, dyn: "mp", words: "摇摆，放松", r: "r:h. r:h.", l: B.C },
  { r: "r:h. r:h.", l: B.C },
  { r: "r:q. [E4,Bb4]:q [E4,Bb4]:e r:h.", l: B.C },
  { wedge: "crescendo", r: "r:q. [E4,Bb4]:q [E4,Bb4]:e r:q [E4,Bb4]:e [F4,B4]:q.", l: B.C },
  ...m(chorus1, { dyn: "mf" }, { 8: { dyn: "f" }, 10: { dyn: "mf" } }),
  ...m(chorus2, { dyn: "mf" }, { 1: { dyn: "p" }, 2: { dyn: "mf" }, 3: { dyn: "p" }, 4: { dyn: "mf" }, 5: { dyn: "p" }, 6: { dyn: "mf" }, 8: { dyn: "f" } }),
  ...m(chorus3, { dyn: "mp" }, { 4: { dyn: "p" }, 8: { dyn: "mf" }, 11: { wedge: "crescendo" } }),
  ...m(chorus4, { dyn: "ff" }, { 8: { dyn: "f" }, 10: { dyn: "ff" } }),
  { section: 1, dyn: "ff", r: "[E5,G5,C6]:q. r:q E5:e F5:q Fs5:e G5:q.", l: "[C2,C3]:q. r:q E2:e F2:q Fs2:e G2:q." },
  { tempo: 92, quietTempo: true, r: "r:q. [F5,G5,B5]:q. [Bb4,E5,A5]:h.", l: "r:q. [G1,G2]:q. [C2,Bb2]:h." },
  { tempo: 80, quietTempo: true, dyn: "p", r: "r:q. r:q. C7:e r:q r:q.", l: "r:h. r:q. C1:e r:q" },
];

module.exports = {
  id: "last-call",
  piece: { title: "打烊前的蓝调", composer: "Claude", fifths: 0, beats: 12, beatType: 8, beatLen: 1.5, pedal: 0, measures },
  meta: {
    title: "打烊前的蓝调", subtitle: "Last Call Boogie", genre: "布吉沃吉 / 蓝调", metric: "12/8 摇摆", tonality: "C 蓝调",
    intro: "凌晨一点,小酒馆里只剩两桌客人。酒保在擦杯子,钢琴手说:再来最后一首。结果越弹越起劲,谁也没走。",
    tips: [
      "先跟左手点脚:它从头到尾在长短长短地走,这种滚动的低音就叫布吉。能跟着它点头,就算听进去了。",
      "数 12 小节:全曲是同一套和弦转 4 圈,每圈 12 小节。和弦几乎不变,花样全在右手,爵士和摇滚乐的老祖宗就是这么玩的。",
      "找那些“弹歪”的音:降 E 紧贴着滑进 E,两个音挤在一起像人声拐弯。这就是蓝调音,又乐又有点苦。",
    ],
    sections: [
      { measure: 1, title: "左手先进场", text: "只有低音在走,像有人推门进来先跺了跺脚。第三小节右手插进几下和弦,故意让开第一拍,身子会不由自主地想去补上那一下。" },
      { measure: 5, title: "第一圈:主题", text: "右手报出招牌句子。开头那个倚音从降 E 滑到 E,是整首曲子的口音。同一句话说两遍,是蓝调的老规矩。" },
      { measure: 9, title: "换和弦,不换话", text: "低音搬到 F,右手几乎原样再说一次,只把 E 改成降 E。一个音变了,脸色就沉下来一点。" },
      { measure: 13, title: "收尾的坡道", text: "G、F、C 三级台阶走下来,每圈的最后四小节都是这样。记住这个感觉,后面三圈你会提前猜到。" },
      { measure: 17, title: "第二圈:一问一答", text: "响的一句从高处滚下来,轻的一句用两三下和弦应声。像台上和台下在斗嘴,注意强弱的对比。" },
      { measure: 23, title: "多绕两个弯", text: "这一圈的后半换了更爵士的走法,中间借了 A7 和 D 小七两个和弦,回家的路变远了,风景也多了。" },
      { measure: 29, title: "第三圈:低音停了", text: "左手每小节只砸一下就收手,这招叫停顿时间(stop-time)。空出来的地方全给右手独白,心里要替它把拍子数下去。" },
      { measure: 33, title: "低音回来", text: "左手重新滚起来,右手缩成短促的和弦,压着声音说话。这是在为最后一圈攒劲。" },
      { measure: 41, title: "第四圈:全场一起", text: "音量全开。右手的和弦从低半音的地方猛地往上滑进正确位置,模仿的是一整排铜管。" },
      { measure: 49, title: "最后的坡道", text: "走的是第二圈那条绕远的路,右手跑到全曲最热闹的地方。该结账了,可谁也不想先站起来。" },
      { measure: 53, title: "关灯", text: "左右手一起往上走四步,停住,一个懒洋洋的大和弦。然后最高处叮一声,最低处咚一声:灯关了,门也关了。" },
    ],
  },
};
