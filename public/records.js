// 我的记录:写好的曲子和赏析。
//   本机模式(没有账号,如 GitHub Pages):都存在这个浏览器里
//   账号模式:以服务器为准;先落到浏览器再上传,断网也不会丢,下次打开自动补传

const LOCAL = "goldenHall.";
const store = globalThis.localStorage;

/** 调服务器接口;出错时抛出带 status 的 Error(断网时 status 为 0) */
export async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, { method, credentials: "same-origin", headers: body ? { "Content-Type": "application/json" } : {}, body: body && JSON.stringify(body) });
  } catch {
    throw Object.assign(new Error("连不上服务器，请检查网络"), { status: 0 });
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || json === null) throw Object.assign(new Error(json?.error || "服务器没有正常回应"), { status: res.status });
  return json;
}

const readJson = (key) => {
  try {
    return JSON.parse(store.getItem(key));
  } catch {
    return null;
  }
};
const itemsIn = (prefix) => {
  const out = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key.startsWith(prefix)) out.push([key.slice(prefix.length), readJson(key)]);
  }
  return out.filter(([, v]) => v);
};
const newest = (list) => list.sort((a, b) => b.createdAt - a.createdAt);

let account = null; // 登录的用户;null = 本机模式或游客
let guest = false; // 有账号系统但没登录:什么都不存
let works = [];
let guides = new Map(); // key -> 赏析,或 true(在服务器上,还没取)
const slot = () => (account ? `${LOCAL}u${account.id}.` : LOCAL); // 账号模式下是「待上传」区

async function flush() {
  let left = 0;
  for (const [id, work] of itemsIn(slot() + "work:")) {
    try {
      await api("PUT", "/api/works", work);
      store.removeItem(slot() + "work:" + id);
    } catch {
      left++;
    }
  }
  for (const [key, guide] of itemsIn(slot() + "aiGuide:")) {
    try {
      await api("PUT", "/api/guides", { key, guide });
      store.removeItem(slot() + "aiGuide:" + key);
    } catch {
      left++;
    }
  }
  return left;
}

/** 换人(或进入本机模式 / 游客模式)时载入记录 */
export async function openRecords(user, { asGuest = false } = {}) {
  account = user;
  guest = asGuest;
  works = [];
  guides = new Map();
  if (guest) return;
  if (!account) {
    works = newest(itemsIn(LOCAL + "work:").map(([, w]) => w));
    guides = new Map(itemsIn(LOCAL + "aiGuide:"));
    return;
  }
  await flush();
  const [a, b] = await Promise.all([api("GET", "/api/works"), api("GET", "/api/guides")]);
  if (account !== user) return;
  const waiting = itemsIn(slot() + "work:").map(([, w]) => w);
  works = newest([...waiting, ...a.works.filter((w) => !waiting.some((x) => x.id === w.id))]);
  guides = new Map([...b.keys.map((k) => [k, true]), ...itemsIn(slot() + "aiGuide:")]);
}

export const listWorks = () => works;

/** 保存一首。返回是否已经到了服务器(本机模式恒为 true);连浏览器也存不下时抛错 */
export async function saveWork(work) {
  works = newest([work, ...works.filter((w) => w.id !== work.id)]);
  let local = true;
  try {
    store.setItem(slot() + "work:" + work.id, JSON.stringify(work));
  } catch (e) {
    if (!account) throw e;
    local = false;
  }
  if (!account) {
    navigator.storage?.persist?.().catch(() => {}); // 请浏览器别在空间紧张时清掉
    return true;
  }
  try {
    await api("PUT", "/api/works", work);
    store.removeItem(slot() + "work:" + work.id);
    return true;
  } catch (e) {
    if (!local) throw e;
    return false;
  }
}

export async function removeWork(id) {
  if (account) await api("POST", "/api/works/delete", { id });
  store.removeItem(slot() + "work:" + id);
  works = works.filter((w) => w.id !== id);
}

/** 上传的谱子按内容认,不按文件名 */
export function guideKey(url, notes) {
  if (url) return url;
  let h = 2166136261;
  for (const n of notes) h = Math.imul(h ^ (n.midi * 4096 + Math.round(n.q * 24)), 16777619);
  return "upload:" + (h >>> 0).toString(36) + "-" + notes.length;
}
export const hasGuide = (key) => guides.has(key);
export async function loadGuide(key) {
  const found = guides.get(key);
  if (found !== true) return found || null;
  const guide = await api("GET", "/api/guides?key=" + encodeURIComponent(key)).catch(() => null);
  if (guide) guides.set(key, guide);
  return guide;
}
export async function saveGuide(key, guide) {
  guides.set(key, guide);
  try {
    store.setItem(slot() + "aiGuide:" + key, JSON.stringify(guide));
  } catch {
    // 存满了:这次照常显示
  }
  if (!account) return;
  await api("PUT", "/api/guides", { key, guide }).then(() => store.removeItem(slot() + "aiGuide:" + key), () => {});
}

/** 这个浏览器里、还没归入任何账号的记录(以前本机使用时留下的) */
export const strayCount = () => (account ? itemsIn(LOCAL + "work:").length : 0);
export async function adoptStrays() {
  for (const kind of ["work:", "aiGuide:"]) {
    for (const [id, value] of itemsIn(LOCAL + kind)) {
      if (kind === "work:") await saveWork(value);
      else await saveGuide(id, value);
      store.removeItem(LOCAL + kind + id);
    }
  }
}

export async function exportRecords() {
  const out = {};
  for (const key of guides.keys()) out[key] = await loadGuide(key);
  return JSON.stringify({ app: "goldenHall", version: 1, works, guides: out });
}
/** 导入之前导出的文件,返回新增的曲子数 */
export async function importRecords(textContent) {
  let data;
  try {
    data = JSON.parse(textContent);
  } catch {}
  if (data?.app !== "goldenHall" || !Array.isArray(data.works)) throw new Error("这不是从金色大厅导出的记录");
  let added = 0;
  for (const w of data.works) {
    if (works.some((x) => x.id === w.id) || !w?.raw?.measures) continue;
    await saveWork(w);
    added++;
  }
  for (const [key, guide] of Object.entries(data.guides || {})) if (guide && !guides.has(key)) await saveGuide(key, guide);
  return added;
}

export function downloadText(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]/g, "_");
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
