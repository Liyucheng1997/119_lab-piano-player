// 指法规划放在后台线程:难曲要算一两秒,不能卡住画面。
import { planPerformance } from "./fingering.js";

self.onmessage = ({ data: { id, notes, pedals } }) => {
  try {
    self.postMessage({ id, plan: planPerformance(notes, pedals) });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};
