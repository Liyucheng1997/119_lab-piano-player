// 《雨巷灯火》:降 G 宫五声调式夜曲。主旋律只落在五个黑键上,中段转入同名关系小调时白键才出现。
const { slur } = require("../../public/score-writer.js");

// 左手八分音符琶音(一小节 8 个)与十六分音符波浪(8 个一组,弹两遍)
const arp = (s) => s.split(" ").map((n) => n + ":e").join(" ");
const wave = (s) => [s, s].join(" ").split(" ").map((n) => n + ":s").join(" ");

const L = {
  Gb: "Gb2 Db3 Gb3 Ab3 Bb3 Ab3 Gb3 Db3",
  DbF: "F2 Db3 F3 Ab3 Db4 Ab3 Db3 Ab2",
  Ebm7: "Eb2 Bb2 Eb3 Gb3 Db4 Gb3 Eb3 Bb2",
  Abm7: "Ab2 Eb3 Gb3 Cb4 Eb4 Cb4 Gb3 Eb3",
  Cb7M: "Cb3 Gb3 Bb3 Db4 Eb4 Db4 Bb3 Gb3",
  GbBb: "Bb2 Db3 Gb3 Bb3 Db4 Bb3 Gb3 Db3",
  AbmDb: "Ab2 Eb3 Gb3 Cb4 Db3 Ab3 Cb4 Ab3",
};
const cadence = "Gb2:e Db3:e Gb3:e Ab3:e Bb3:h";
const theme = [
  "Bb4:q. Db5:e Eb5:q Db5:e Bb4:e",
  "Ab4:h. Gb4:e Ab4:e",
  "Bb4:q. Ab4:e Gb4:q Eb4:q",
  "Ab4:w",
  "Bb4:q. Db5:e Eb5:q Gb5:e Eb5:e",
  "Db5:h. Bb4:e Db5:e",
  "Eb5:e Db5:e Bb4:q Ab4:e Bb4:e Ab4:q",
  "Gb4:w",
];
const themeLeft = [arp(L.Gb), arp(L.DbF), arp(L.Ebm7), arp(L.Abm7), arp(L.Cb7M), arp(L.GbBb), arp(L.AbmDb), cadence];

// 主题第二次:高八度,旋律下方加平行四度(古筝、琵琶常见的双音),长音处滴下雨点
const themeHigh = [
  "[Gb5,Bb5]:q. [Ab5,Db6]:e [Bb5,Eb6]:q [Ab5,Db6]:e [Gb5,Bb5]:e",
  "[Eb5,Ab5]:h Eb6:s Db6:s Bb5:s Ab5:s Gb5:e Ab5:e",
  "[Gb5,Bb5]:q. [Eb5,Ab5]:e [Db5,Gb5]:q [Bb4,Eb5]:q",
  "[Eb5,Ab5]:h Eb5:s Ab5:s Bb5:s Db6:s Eb6:q",
  "[Gb5,Bb5]:q. [Ab5,Db6]:e [Bb5,Eb6]:q [Db6,Gb6]:e [Bb5,Eb6]:e",
  "[Ab5,Db6]:h Eb6:s Db6:s Bb5:s Ab5:s Bb5:e Db6:e",
  "[Bb5,Eb6]:e [Ab5,Db6]:e [Gb5,Bb5]:q [Eb5,Ab5]:e [Gb5,Bb5]:e [Eb5,Ab5]:q",
  "[Db5,Gb5]:h. r:q",
];
const deep = (line, bass) => line.replace(/^\S+:e/, bass + ":e");
const themeHighLeft = [
  deep(themeLeft[0], "Gb1"), themeLeft[1], deep(themeLeft[2], "Eb2"), deep(themeLeft[3], "Ab1"),
  deep(themeLeft[4], "Cb2"), themeLeft[5], deep(themeLeft[6], "Ab1"), "Gb1:e Db3:e Gb3:e Ab3:e Bb3:e Db4:e Bb3:q",
];

const W = {
  Ebm: "Eb2 Bb2 Eb3 F3 Gb3 F3 Eb3 Bb2",
  Cb: "Cb2 Gb2 Cb3 Eb3 Gb3 Eb3 Cb3 Gb2",
  Gb: "Gb2 Db3 Gb3 Ab3 Bb3 Ab3 Gb3 Db3",
  DbF: "F2 Db3 F3 Ab3 Db4 Ab3 F3 Db3",
  Abm7: "Ab2 Eb3 Gb3 Cb4 Eb4 Cb4 Gb3 Eb3",
  Db7: "Db2 Ab2 Db3 F3 Cb4 F3 Db3 Ab2",
  Cb7M: "Cb2 Gb2 Cb3 Eb3 Bb3 Eb3 Cb3 Gb2",
  Db: "Db2 Ab2 Db3 F3 Ab3 F3 Db3 Ab2",
  Bb7: "Bb1 F2 Bb2 D3 Ab3 D3 Bb2 F2",
  Dbsus: "Db2 Ab2 Db3 Gb3 Cb4 Gb3 Db3 Ab2",
};
const middle = [
  ["Eb5:q F5:e Gb5:e Bb5:h", "Ebm"],
  ["Ab5:q Gb5:e Eb5:e Gb5:h", "Cb"],
  ["Db5:q Eb5:e Gb5:e Ab5:q. Bb5:e", "Gb"],
  ["F5:h. Db5:q", "DbF"],
  ["Eb5:q F5:e Gb5:e Bb5:q Db6:q", "Ebm"],
  ["Eb6:h Db6:e Bb5:e Gb5:q", "Cb"],
  ["Ab5:q. Bb5:e Cb6:q Bb5:e Ab5:e", "Abm7"],
  ["Ab5:h F5:q Ab5:q", "Db7"],
  ["[Eb5,Eb6]:q. [F5,F6]:e [Gb5,Gb6]:h", "Cb7M"],
  ["[F5,F6]:q. [Eb5,Eb6]:e [Db5,Db6]:h", "Db"],
  ["[D5,D6]:q [F5,F6]:q [Ab5,Ab6]:q [F5,F6]:q", "Bb7"],
  ["[Gb5,Gb6]:h [Eb5,Eb6]:h", "Ebm"],
  ["Cb6:q Bb5:e Ab5:e Gb5:q Eb5:q", "Abm7"],
  ["Db5:h. r:q", "Dbsus"],
];

const measures = [
  { section: 1, tempo: 60, dyn: "pp", words: "如细雨", r: "Db6:s Ab5:s Eb6:e Bb5:q Db6:s Ab5:s Eb6:e Bb5:q", l: "[Gb2,Db3]:w" },
  { r: "Gb6:s Db6:s Bb5:e Ab5:q Eb6:s Bb5:s Ab5:e Gb5:q", l: "[Eb2,Bb2]:w" },
  { r: "Db6:s Ab5:s Eb6:e Bb5:q Db6:s Ab5:s Eb6:e Bb5:q", l: "[Cb3,Gb3]:w" },
  { r: "Eb6:s Db6:s Bb5:e Ab5:e Gb5:e Eb5:h", l: "[Db3,Ab3]:w" },
  ...theme.map((r, i) => ({ r: slur(r), l: themeLeft[i], ...(i === 0 && { section: 1, tempo: 63, dyn: "p", words: "如歌" }), ...(i === 4 && { dyn: "mp" }), ...(i === 6 && { wedge: "diminuendo" }) })),
  ...themeHigh.map((r, i) => ({ r, l: themeHighLeft[i], ...(i === 0 && { section: 1, dyn: "mp", words: "檐下滴雨" }), ...(i === 4 && { dyn: "mf" }), ...(i === 6 && { dyn: "mp", wedge: "diminuendo" }) })),
  ...middle.map(([r, l], i) => ({
    r: i < 8 || i > 11 ? slur(r) : r, l: wave(W[l]), pedal: i > 7 && i < 12 ? 2 : 1,
    ...(i === 0 && { section: 1, tempo: 72, dyn: "mp", words: "渐渐流动" }),
    ...(i === 4 && { dyn: "mf" }), ...(i === 6 && { wedge: "crescendo" }), ...(i === 7 && { wedge: "crescendo" }),
    ...(i === 8 && { section: 1, dyn: "f", words: "敞开地" }), ...(i === 10 && { dyn: "ff" }), ...(i === 11 && { dyn: "f", wedge: "diminuendo" }),
    ...(i === 12 && { tempo: 64, quietTempo: true, dyn: "mp", wedge: "diminuendo" }), ...(i === 13 && { tempo: 52, quietTempo: true, dyn: "p" }),
  })),
  ...theme.map((r, i) => ({
    r: slur(["Bb5:q. Db6:e Eb6:q Db6:e Bb5:e", "Ab5:h. Gb5:e Ab5:e", "Bb5:q. Ab5:e Gb5:q Eb5:q", "Ab5:h Eb6:s Db6:s Bb5:e Ab5:q"][i] || r), l: themeLeft[i],
    ...(i === 0 && { section: 1, tempo: 60, dyn: "pp", words: "远去" }), ...(i === 4 && { dyn: "p" }), ...(i === 6 && { tempo: 54, quietTempo: true, wedge: "diminuendo" }), ...(i === 7 && { tempo: 50, quietTempo: true, dyn: "pp" }),
  })),
  { section: 1, tempo: 54, dyn: "pp", words: "雨声渐稀", r: "Db6:s Ab5:s Eb6:e Bb5:q r:h", l: "[Gb2,Db3]:w" },
  { r: "r:q Eb6:s Bb5:s Ab5:e Gb5:h", l: "[Cb3,Gb3]:w" },
  { tempo: 46, quietTempo: true, r: "r:h Db6:e Eb6:e r:q", l: "Gb2:e Db3:e Gb3:e Ab3:e Bb3:h" },
  { tempo: 40, quietTempo: true, r: "r:q [Bb5,Gb6]:h.", l: "[Gb1,Db2]:w" },
];

module.exports = {
  id: "lanterns",
  piece: { title: "雨巷灯火", composer: "Claude", fifths: -6, beats: 4, beatType: 4, pedal: 1, measures },
  meta: {
    title: "雨巷灯火", subtitle: "Lanterns in the Rain", genre: "中国风夜曲", metric: "4/4", tonality: "降 G 宫",
    intro: "江南的雨夜,一个人撑伞走过石板巷。檐角滴水,两旁的灯笼在湿地上拖出长长的倒影。曲子从几滴雨开始,走到灯火最亮的地方,再慢慢走远。",
    tips: [
      "看手:主旋律只用五个黑键。降 G、降 A、降 B、降 D、降 E 正好组成中国传统的五声音阶,所以怎么走都有水墨味。",
      "等白键:走到中段,F 这个白键进入旋律,味道一下子从清淡变得浓郁,那就是情绪转折的地方。",
      "听左手:开头是一整小节才换一次的长音,然后是流水般的琶音,最后变成翻涌的十六分音符。雨有多大,左手会告诉你。",
    ],
    sections: [
      { measure: 1, title: "雨点", text: "右手在高处零星地敲,每组四个音,越落越长,像水珠落在瓦上弹两下才停住。左手只托着空空的五度,没有大调或小调的表情,巷子里还没有人。" },
      { measure: 5, title: "灯下的人", text: "主题出现。第一句从降 B 往上探一步又落回来,像走几步停下来看看。留意右手:手指始终在黑键上。" },
      { measure: 9, title: "第二句走得更远", text: "同样的开头,这次多爬了一级,碰到降 G 才回头。前一句像在问,这一句像在答,最后稳稳落在主音上。" },
      { measure: 13, title: "檐下滴雨", text: "主题升高八度,每个音下面多垫了一个音,多是平行四度,古筝和琵琶常用这种双音。句子停下来的空当里,会有一串十六分音符滴下来,那是开头的雨。" },
      { measure: 21, title: "转进深巷", text: "调性滑向降 E 小调,左手密成一片水声。旋律里第一次出现白键 F,原本不食烟火的曲子有了心事。" },
      { measure: 25, title: "脚步加快", text: "旋律一句比一句高,音量也慢慢推起来。左手的波浪没有停过,它在把右手往前送。" },
      { measure: 29, title: "满街灯火", text: "全曲的最高点,旋律换成宽阔的八度。第三小节有个还原 D,它不属于这个调,听起来格外亮,像拐过弯忽然看见整条街的灯。" },
      { measure: 33, title: "回头望", text: "力气收住,旋律一级一级往下走,速度也放慢了。最后停在一个没有解决的和弦上,等着主题回来。" },
      { measure: 35, title: "远去", text: "主题重现,更轻也更高,像隔着雨幕回想刚才那段路。听过中段以后再听它,同样的音会显得更安静。" },
      { measure: 43, title: "雨声渐稀", text: "开头的雨滴又来了,一次比一次少,休止越来越长。最后低处先响一声,高处再应一声,中间全空着,巷子又没有人了。" },
    ],
  },
};
