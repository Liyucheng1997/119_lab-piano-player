// 琴键的横向位置。纯计算,不依赖 three.js;尺寸与 grand-piano.js 一致。

export const WHITE_KEY = 0.02355; // 白键宽(米)
const WHITE_OF_PC = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const BLACK_PC = new Set([1, 3, 6, 8, 10]);
const BLACK_SHIFT = { 1: -0.1, 3: 0.1, 6: -0.13, 8: 0, 10: 0.13 };
export const isBlack = (m) => BLACK_PC.has(((m % 12) + 12) % 12);

// 琴键中心的横坐标,单位 = 白键宽,0 = 键盘正中
export function keyPos(midi) {
  const pc = ((midi % 12) + 12) % 12;
  const white = Math.floor(midi / 12) * 7 + WHITE_OF_PC[pc] - 12; // A0 = 0 号白键
  return (BLACK_PC.has(pc) ? white + 1 + BLACK_SHIFT[pc] : white + 0.5) - 26;
}
