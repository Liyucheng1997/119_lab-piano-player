// 中文排版:紧挨汉字(或中文引号)的半角标点换成全角
const CJK = "[\\u4e00-\\u9fff\\u3000-\\u303f“”‘’）】》]";
const MAP = { ",": "，", ":": "：", ";": "；", "?": "？", "!": "！" };
const AFTER = new RegExp(`(${CJK})([,:;?!])\\s*`, "g");
const BEFORE = /([A-Za-z0-9)])([,:;?!])(?=[\u4e00-\u9fff“‘])/g;
export const zh = (s) =>
  String(s)
    .replace(/\(([^()]*[\u4e00-\u9fff][^()]*)\)/g, "（$1）")
    .replace(AFTER, (_, a, p) => a + MAP[p])
    .replace(BEFORE, (_, a, p) => a + MAP[p]);
