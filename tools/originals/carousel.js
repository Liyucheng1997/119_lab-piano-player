// 《旋转木马的最后一圈》:a 小调圆舞曲。低音半音下行,主题是一个绕圈的小音型;最后速度逐步停下,落在 A 大调。
const { slur } = require("../../public/score-writer.js");

const waltz = (bass, chord) => `${bass}:q ${chord}:q ${chord}:q`;
const L = {
  Am: waltz("A2", "[E3,A3,C4]"), EGs: waltz("Gs2", "[E3,B3,D4]"), CG: waltz("G2", "[E3,G3,C4]"), DFs: waltz("Fs2", "[D3,A3,C4]"),
  F: waltz("F2", "[C3,F3,A3]"), CE: waltz("E2", "[C3,G3,C4]"), BDs: waltz("Ds2", "[Fs3,A3,B3]"), E7: waltz("E2", "[D3,Gs3,B3]"),
  DmF: waltz("F2", "[D3,F3,A3]"), AmE: waltz("E2", "[C3,E3,A3]"), Dm7: waltz("D2", "[C3,F3,A3]"), G7: waltz("G2", "[D3,F3,B3]"),
  C: waltz("C3", "[E3,G3,C4]"), C7: waltz("C3", "[E3,G3,Bb3]"), Fm: waltz("F2", "[C3,F3,Ab3]"), A7: waltz("A2", "[E3,G3,Cs4]"),
};
const lineA = ["Am", "EGs", "CG", "DFs", "F", "CE", "BDs", "E7", "Am", "EGs", "CG", "DFs", "DmF", "AmE", "E7", "Am"];
const themeA = [
  "E5:e Ds5:e E5:q C6:q", "B5:h Gs5:q", "G5:e Fs5:e G5:q C6:q", "A5:h Fs5:q",
  "F5:e E5:e F5:q A5:q", "G5:h E5:q", "Ds5:e E5:e Fs5:q A5:q", "Gs5:q B5:q D6:q",
  "E6:e Ds6:e E6:q C6:q", "B5:h E5:q", "G5:e Fs5:e G5:q E6:q", "D6:q C6:q A5:q",
  "F5:q A5:q D6:q", "C6:h A5:q", "B5:e A5:e Gs5:q B5:q", "A5:h.",
];
const e6 = (s) => s.split(" ").map((n) => n + ":e").join(" ");
const themeRun = [
  e6("E5 Ds5 E5 A5 C6 E6"), e6("D6 B5 Gs5 E5 Gs5 B5"), e6("G5 Fs5 G5 C6 E6 G6"), e6("Fs6 D6 A5 Fs5 A5 D6"),
  e6("F5 E5 F5 A5 C6 F6"), e6("E6 C6 G5 E5 G5 C6"), e6("Ds5 Fs5 A5 B5 Ds6 Fs6"), e6("E6 D6 B5 Gs5 F5 D5"),
  e6("E5 Ds5 E5 A5 C6 E6"), e6("D6 B5 Gs5 B5 E6 D6"), e6("C6 G5 E5 G5 C6 E6"), e6("Fs6 E6 D6 C6 A5 Fs5"),
  e6("F5 A5 D6 F6 D6 A5"), e6("E6 C6 A5 E5 A5 C6"), e6("B5 Gs5 E5 Gs5 B5 D6"), "C6:q A5:h",
];
const themeB = [
  ["A5:h C6:q", "F"], ["A5:q G5:q F5:q", "F"], ["G5:h C6:q", "CE"], ["G5:q F5:q E5:q", "CE"],
  ["F5:h A5:q", "Dm7"], ["G5:q F5:q D5:q", "G7"], ["E5:h.", "C"], ["G5:q A5:q Bb5:q", "C7"],
  ["[A5,C6]:h F6:q", "F"], ["[Ab5,C6]:q Bb5:q Ab5:q", "Fm"], ["[E5,G5]:h E6:q", "CE"], ["E6:q Cs6:q A5:q", "A7"],
  ["D6:h C6:q", "Dm7"], ["B5:q A5:q G5:q", "G7"], ["C6:h.", "C"], ["B5:q Gs5:q E5:q", "E7"],
];
const big = (bass, chord) => `${bass}:q ${chord}:q ${chord}:q`;
const themeC = [
  ["[E5,E6]:e [Ds5,Ds6]:e [E5,E6]:q [C6,C7]:q", big("[A1,A2]", "[E3,A3,C4]")], ["[B5,B6]:h [Gs5,Gs6]:q", big("[Gs1,Gs2]", "[E3,B3,D4]")],
  ["[G5,G6]:e [Fs5,Fs6]:e [G5,G6]:q [C6,C7]:q", big("[G1,G2]", "[E3,G3,C4]")], ["[A5,A6]:h [Fs5,Fs6]:q", big("[Fs1,Fs2]", "[D3,A3,C4]")],
  ["[F5,F6]:e [E5,E6]:e [F5,F6]:q [A5,A6]:q", big("[F1,F2]", "[C3,F3,A3]")], ["[G5,G6]:h [E5,E6]:q", big("[E1,E2]", "[C3,G3,C4]")],
  ["[Ds5,Ds6]:e [E5,E6]:e [Fs5,Fs6]:q [A5,A6]:q", big("[Ds2,Ds3]", "[Fs3,A3,B3]")], ["[Gs5,Gs6]:h [E5,E6]:q", big("[E1,E2]", "[D3,Gs3,B3]")],
  ["[A5,C6,A6]:h [G5,G6]:q", big("[F1,F2]", "[C3,F3,A3]")], ["[F5,F6]:q [E5,E6]:q [D5,D6]:q", big("[F1,F2]", "[C3,F3,A3]")],
  ["[F5,A5,F6]:h [E5,E6]:q", big("[D2,D3]", "[F3,A3,D4]")], ["[D5,D6]:q [C5,C6]:q [B4,B5]:q", big("[D2,D3]", "[F3,Gs3,B3]")],
  ["[C5,E5,C6]:h [E5,A5,E6]:q", big("[E2,E3]", "[A3,C4]")], ["[D5,F5,D6]:h [F5,Bb5,F6]:q", big("[Bb1,Bb2]", "[D3,F3,Bb3]")],
  ["[E5,Gs5,E6]:h.", "[E1,E2]:q [B2,E3,Gs3]:h"], [e6("E6 D6 B5 Gs5 E5 D5"), "[E2,B2,D3]:h."],
];
const last = [
  ["E6:e Ds6:e E6:q C7:q", L.Am, 104], ["B6:h Gs6:q", L.EGs, 102], ["G6:e Fs6:e G6:q C7:q", L.CG, 98], ["A6:h Fs6:q", L.DFs, 93],
  ["F6:e E6:e F6:q A6:q", L.F, 87], ["G6:h E6:q", L.CE, 80], ["Ds6:e E6:e Fs6:q A6:q", L.BDs, 72], ["Gs6:h.", L.E7, 64],
  ["E6:e Ds6:e E6:q r:q", "A2:q [E3,A3,C4]:h", 58], ["r:q E6:e Ds6:e E6:q", "[A2,E3]:h.", 52], ["D6:h.", "F2:q [D3,A3]:h", 48], ["B5:h Gs5:q", "E2:q [D3,B3]:h", 45],
  ["A5:h.", "A2:q E3:q A3:q", 44], ["r:q Cs6:q E6:q", "[A2,E3]:h.", 42], ["A6:h.", "[A1,E2]:h.", 38],
];

const measures = [
  { section: 1, tempo: 84, dyn: "p", words: "像上了发条", r: "A5:e C6:e E6:q r:q", l: "A2:h." },
  { tempo: 98, quietTempo: true, r: "Gs5:e B5:e E6:q r:q", l: "Gs2:h." },
  { tempo: 116, quietTempo: true, wedge: "crescendo", r: e6("A5 C6 E6 C6 A5 E5"), l: L.Am },
  { tempo: 134, quietTempo: true, wedge: "crescendo", r: e6("Gs5 B5 D6 B5 Gs5 E5"), l: L.E7 },
  ...themeA.map((r, i) => ({ r: slur(r), l: L[lineA[i]], ...(i === 0 && { section: 1, tempo: 148, dyn: "mp", words: "圆舞曲" }), ...(i === 8 && { dyn: "mf" }), ...(i === 14 && { dyn: "mp" }) })),
  ...themeRun.map((r, i) => ({ r: slur(r), l: L[lineA[i]], ...(i === 0 && { section: 1, tempo: 154, dyn: "mf", words: "转起来" }), ...(i === 8 && { dyn: "mf" }), ...(i === 10 && { wedge: "crescendo" }), ...(i === 12 && { dyn: "f" }), ...(i === 15 && { dyn: "mp", wedge: "diminuendo" }) })),
  ...themeB.map(([r, l], i) => ({ r: slur(r), l: L[l], ...(i === 0 && { section: 1, tempo: 132, dyn: "p", words: "温柔地" }), ...(i === 8 && { dyn: "mp" }), ...(i === 9 && { dyn: "p" }), ...(i === 10 && { dyn: "mp" }), ...(i === 15 && { tempo: 120, quietTempo: true, wedge: "crescendo" }) })),
  ...themeC.map(([r, l], i) => ({ r, l, ...(i === 0 && { section: 1, tempo: 166, dyn: "f", words: "越转越快" }), ...(i === 6 && { wedge: "crescendo" }), ...(i === 8 && { dyn: "ff" }), ...(i === 14 && { tempo: 140, quietTempo: true }), ...(i === 15 && { tempo: 92, quietTempo: true, dyn: "mf", wedge: "diminuendo" }) })),
  ...last.map(([r, l, tempo], i) => ({ r: slur(r), l, tempo, quietTempo: i > 0, ...(i === 0 && { section: 1, dyn: "pp", words: "像八音盒，逐渐停下" }), ...(i === 12 && { dyn: "pp" }) })),
];

module.exports = {
  id: "carousel",
  piece: { title: "旋转木马的最后一圈", composer: "Claude", fifths: 0, beats: 3, beatType: 4, beatLen: 3, pedal: 1, measures },
  meta: {
    title: "旋转木马的最后一圈", subtitle: "The Last Turn of the Carousel", genre: "小调圆舞曲", metric: "3/4", tonality: "a 小调",
    intro: "游乐园明天就要拆了。守园的老人给旋转木马上好发条,让它空着转最后一圈。它越转越快,快到像从前坐满孩子的样子,然后发条一点点松掉。",
    tips: [
      "认住绕圈的小音型:主题开头三个音 E、升 D、E,往下碰一下又回来,正好画一个小圈。整首曲子都从它长出来。",
      "听低音下楼梯:左手每小节第一个音是 A、升 G、G、升 F、F、E,半音半音往下沉。旋律在转,脚下在陷,所以华丽里总带点伤感。",
      "感觉速度:发条上紧、转快、转到最快、松掉。最后一段每小节都比前一小节慢一点,直到停住。",
    ],
    sections: [
      { measure: 1, title: "上发条", text: "几个音试着动一下,停住,再动一下。速度一小节比一小节快,木马慢慢醒过来。" },
      { measure: 5, title: "主题:绕一个小圈", text: "左手“嘭嚓嚓”是标准的圆舞曲步子。右手的 E、升 D、E 画出第一个圈,后面几小节把同一个圈放低一点再画。" },
      { measure: 13, title: "抬起头来", text: "主题从高八度重新开始,走得更开阔。低音还是同一串下行的台阶,听听高处的明亮和低处的下沉怎样同时存在。" },
      { measure: 21, title: "转起来", text: "旋律化成不停的八分音符,原来的主题藏在每小节的头几个音里。画面从看木马变成坐在木马上,景物开始连成一片。" },
      { measure: 37, title: "旧日的孩子", text: "转入明亮的大调,音符一下子变少。这是回忆:旋律很简单,像小时候会哼的歌。" },
      { measure: 45, title: "云遮了一下", text: "回忆的第二句加了伴唱的低声部。第二小节里 A 降成了降 A,大调忽然蒙上一层阴影,只有一小节,别错过。" },
      { measure: 53, title: "越转越快", text: "主题用八度全力弹出,左手也沉到最低音区,全曲最快的速度。同样的旋律,从独自哼唱变成了整座游乐园。" },
      { measure: 61, title: "冲到边缘", text: "旋律从最高处一路滑下,又挣扎着往上爬。第六小节撞上一个意料之外的降 B 大和弦,像猛地失重,然后悬停在半空。" },
      { measure: 69, title: "发条松了", text: "主题退到最高的音区,成了八音盒。留意每小节都比上一小节慢一点点,木马自己停不住,也快不起来。" },
      { measure: 77, title: "最后一圈", text: "只剩开头那个小圈还在动,E、升 D、E,停,再一次。它已经没有力气接下去了。" },
      { measure: 81, title: "灯灭之前", text: "曲子一直是小调,最后却停在 A 大调上,升 C 轻轻亮了一下。它不难过,它转完了。" },
    ],
  },
};
