// 金色大厅:界面与流程。三个场景 —— letter(谱纸上写字)、playing(演奏)、free(自己弹)。

import { createPlayer, noteName } from "./player.js";
import { createPaperScore } from "./paper-score.js";
import { dotsOf, drawDots } from "./sketch.js";
import { zh } from "./zh.js";
import { api, openRecords, listWorks, saveWork, removeWork, guideKey, hasGuide, loadGuide, saveGuide, strayCount, adoptStrays, exportRecords, importRecords, downloadText } from "./records.js";
import { getKey, setKey, clearKey, isKeyRemembered, setKeyOwner, MODEL_LABEL } from "./ai/claude.js";
import { composePiece, pieceToXML } from "./ai/compose.js";
import { generateGuide, normalizeGuide } from "./ai/guide.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const keyboard = window.HallPiano || Piano;
const hall = window.ConcertHall || null;
const show = hall ? hall.immersive : null;
if (!hall) {
  document.body.classList.add("no-webgl");
  Piano.build("piano");
}
const narrow = matchMedia("(max-width: 760px), (max-aspect-ratio: 1/1)");
const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const day = (ts) => new Date(ts).toLocaleDateString("zh-CN", { month: "long", day: "numeric" });

const paper = hall ? createPaperScore(hall) : { set: async () => false, blank() {}, sync() {}, timeAt: () => null };
let piece = null; // 正在谱架上的曲子 { name, by, guide, guideKey, work, parsed, xml }
let scene = "letter";

// ================= 短消息 =================
let toastTimer = null;
function toast(message, { action, onAction, ms = 5000 } = {}) {
  const box = $("toast"), button = box.querySelector("button");
  box.querySelector("span").textContent = message;
  button.hidden = !action;
  button.textContent = action || "";
  button.onclick = () => {
    box.classList.remove("show");
    onAction();
  };
  box.classList.add("show");
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => box.classList.remove("show"), ms);
}
const hideToast = () => $("toast").classList.remove("show");

// ================= 场景 =================
function setScene(next) {
  scene = next;
  document.body.dataset.scene = next;
  $("more").hidden = true;
  $("moreBtn").setAttribute("aria-expanded", "false");
  document.body.classList.remove("idle");
  if (show) show.setView(next === "letter" ? "home" : playView);
}
function goHome() {
  player.stop();
  setScene("letter");
  piece = null;
  show?.setNotes(null);
  paper.blank();
  if (composing) drawDraft();
}

let playView = "pianist";
const views = show ? show.views : {};
function setPlayView(name) {
  playView = name;
  stripPref = null;
  $("stripOn").checked = !!show && stripOn();
  $("viewBtn").textContent = views[name] || "";
  if (scene !== "letter") show?.setView(name);
  $("stripOn").checked = !!show && stripOn();
}

// ================= 播放 =================
const player = createPlayer(keyboard, {
  onState(state) {
    $("playBtn").classList.toggle("on", state === "started");
    $("playBtn").setAttribute("aria-label", state === "started" ? "暂停" : "播放");
    wake();
    tick();
  },
  onEnd() {
    document.body.classList.remove("idle");
  },
});
const playFrom = (t) => player.play(t);
const toggle = () => (player.state === "started" ? player.pause() : player.play());

function tick() {
  if (!piece || !player.loaded) return;
  const t = player.time(), total = player.duration;
  $("seekFill").style.width = `${Math.min(100, (t / total) * 100)}%`;
  $("seek").setAttribute("aria-valuenow", Math.round((t / total) * 100));
  $("clock").textContent = `${fmt(Math.min(t, total) / player.rate)} / ${fmt(total / player.rate)}`;
  paper.sync(t);
  updateGuide(t);
}
function loop() {
  if (player.state === "started") tick();
  if (scene === "letter") placeLetter();
  drawStrip();
  requestAnimationFrame(loop);
}

// 演奏中静置 3.5 秒,界面退场
let idleTimer = null;
function wake() {
  document.body.classList.remove("idle");
  clearTimeout(idleTimer);
  if (scene === "playing" && player.state === "started") {
    idleTimer = setTimeout(() => $("more").hidden && !document.querySelector("dialog[open]") && document.body.classList.add("idle"), 3500);
  }
}
["pointermove", "pointerdown", "keydown", "wheel"].forEach((t) => window.addEventListener(t, wake, { passive: true }));

// ================= 乐谱解析(Worker) =================
let worker = null, jobId = 0;
const jobs = new Map();
function parseScore(payload) {
  if (!worker) {
    worker = new Worker("musicxml-worker.js");
    worker.onmessage = ({ data }) => {
      const job = jobs.get(data.id);
      jobs.delete(data.id);
      if (data.ok) job?.resolve(data);
      else job?.reject(new Error(data.error));
    };
    worker.onerror = (e) => {
      jobs.forEach((job) => job.reject(new Error(e.message || "乐谱解析器启动失败")));
      jobs.clear();
      worker = null;
    };
  }
  return new Promise((resolve, reject) => {
    jobs.set(++jobId, { resolve, reject });
    worker.postMessage({ id: jobId, previewMeasureLimit: 1e9, ...payload }, payload.mxlBuffer ? [payload.mxlBuffer] : []);
  });
}

// ================= 把一首曲子放上谱架 =================
let putToken = 0;
/** source: { name, by, url?, xml?, mxlBuffer?, guide?, work? };autoplay 为假时只摆谱 */
async function putOnDesk(source, { autoplay = true } = {}) {
  const mine = ++putToken;
  player.stop();
  setScene("playing");
  piece = null;
  setGuide("none");
  $("nowTitle").textContent = zh(source.name);
  $("nowSub").textContent = "正在摆谱";
  $("clock").textContent = "";
  $("seekFill").style.width = "0";
  document.querySelectorAll(".seek-mark").forEach((m) => m.remove());
  hall?.setScore({ title: source.name, subtitle: source.by, coverLines: ["正在摆谱…"] });
  toast("正在摆谱…", { ms: 0 });
  try {
    let payload = source.mxlBuffer ? { mxlBuffer: source.mxlBuffer } : { xmlText: source.xml };
    if (source.url) {
      const res = await fetch(source.url);
      if (!res.ok) throw new Error("乐谱没能下载");
      payload = /\.mxl_?($|[?#])/i.test(source.url) ? { mxlBuffer: await res.arrayBuffer() } : { xmlText: await res.text() };
    }
    const { parsed, fullXmlText } = await parseScore(payload);
    if (mine !== putToken) return false;
    if (!parsed.notes.length) throw new Error("这份谱里没有音符");
    const key = guideKey(source.url || "", parsed.notes);
    const guide = source.work ? normalizeGuide(source.work.raw, parsed, { name: source.work.raw.title, subtitle: source.work.raw.subtitle }) : source.guide || (await loadGuide(key));
    if (mine !== putToken) return false;
    piece = { ...source, parsed, xml: fullXmlText, key, guide };
    player.load(parsed, show?.setNotes(parsed.notes)?.release || null);
    $("nowSub").textContent = zh([source.by, guide?.genre].filter(Boolean).join(" · "));
    setGuide(guide ? "ready" : waiting.has(key) ? "wait" : "ask");
    await paper.set(fullXmlText, parsed, { title: source.name, subtitle: source.by });
    if (mine !== putToken) return false;
    hideToast();
    tick();
    if (autoplay) await player.play();
    return true;
  } catch (e) {
    if (mine !== putToken) return false;
    goHome();
    toast("没能打开这份谱：" + e.message);
    return false;
  }
}
const openWork = (work, options) => putOnDesk({ name: work.raw.title, by: `${day(work.createdAt)}写下`, xml: pieceToXML(work.raw), work }, options);

// ================= 赏析 =================
const waiting = new Map(); // 正在生成的赏析 key -> { controller, sections, since }
let starts = [], section = -1, swap = null;

function setGuide(state) {
  $("guide").dataset.state = state;
  section = -1;
  const steps = $("guideSteps"), line = document.querySelector(".seek-line");
  steps.replaceChildren();
  line.querySelectorAll(".seek-mark").forEach((m) => m.remove());
  starts = [];
  if (state !== "ready") return;
  const { guide, parsed } = piece;
  starts = guide.sections.map((s) => parsed.measures[s.measure - 1] || 0);
  starts.forEach((t, i) => {
    if (i) {
      const mark = el("span", { className: "seek-mark" });
      mark.style.left = `${(t / parsed.totalDuration) * 100}%`;
      line.append(mark);
    }
    const b = el("button", { title: zh(guide.sections[i].title), onclick: () => playFrom(t) }, el("i"));
    b.setAttribute("aria-label", `从「${guide.sections[i].title}」开始听`);
    b.style.flexGrow = (starts[i + 1] || parsed.totalDuration) - t;
    steps.append(b);
  });
  updateGuide(player.time());
}

function updateGuide(t) {
  if (!starts.length) return;
  let i = 0;
  while (i + 1 < starts.length && starts[i + 1] <= t + 0.05) i++;
  const cells = $("guideSteps").children;
  const end = starts[i + 1] || piece.parsed.totalDuration;
  cells[i].firstChild.style.width = `${Math.min(100, Math.max(0, ((t - starts[i]) / (end - starts[i])) * 100))}%`;
  if (i === section) return;
  const first = section < 0;
  section = i;
  [...cells].forEach((c, k) => k !== i && (c.firstChild.style.width = k < i ? "100%" : "0"));
  const write = () => {
    if (!piece?.guide) return;
    const s = piece.guide.sections[section];
    if (!s) return;
    $("guideTitle").textContent = zh(s.title);
    $("guideText").textContent = zh(s.text);
    $("guideBody").classList.remove("turning");
  };
  clearTimeout(swap);
  if (first) return write();
  $("guideBody").classList.add("turning");
  swap = setTimeout(write, 260);
}

setInterval(() => {
  const job = piece && waiting.get(piece.key);
  if (!job) return;
  const s = Math.round((Date.now() - job.since) / 1000);
  $("guideWait").textContent = job.sections ? `写到第 ${job.sections} 段` : `Claude 正在读谱 ${s} 秒`;
}, 500);

async function askGuide() {
  if (!piece) return;
  const target = piece;
  if (!(await needUser("让 Claude 讲解乐谱，需要先登录。")) || !(await needKey())) return;
  if (waiting.has(target.key)) return;
  const job = { controller: new AbortController(), sections: 0, since: Date.now() };
  waiting.set(target.key, job);
  if (piece === target) setGuide("wait");
  try {
    const { guide } = await generateGuide({
      parsed: target.parsed, meta: { title: target.name, authors: target.by }, signal: job.controller.signal, onProgress: (n) => (job.sections = n),
    });
    saveGuide(target.key, guide);
    waiting.delete(target.key);
    target.guide = guide;
    if (piece === target) setGuide("ready");
    else if (piece?.key === target.key) {
      piece.guide = guide;
      setGuide("ready");
    } else toast(`《${target.name}》的赏析写好了`);
  } catch (e) {
    waiting.delete(target.key);
    if (piece?.key === target.key) setGuide(piece.guide ? "ready" : "ask");
    if (e.needKey) openKeycard(e.message);
    else if (!e.cancelled) toast(e.message, { ms: 9000 });
  }
}

// ================= 跟随谱条 =================
const strip = $("scoreStrip"), stripCanvas = strip.querySelector("canvas"), stripCursor = strip.querySelector(".strip-cursor");
let stripPref = null, stripKey = null, stripScale = 1; // stripPref:null = 看不到谱架的机位自动显示
const stripOn = () => (stripPref === null ? !!show?.wantsStrip : stripPref);
function drawStrip() {
  const line = scene === "playing" && hall && stripOn() ? hall.currentLine() : null;
  strip.classList.toggle("show", !!line);
  if (!line) {
    if (stripKey) document.documentElement.style.setProperty("--strip-h", "0px");
    stripKey = null;
    return;
  }
  const w = innerWidth, h = innerHeight;
  const key = [line.index, line.img.src, w, h].join("|");
  if (stripKey !== key) {
    stripKey = key;
    // 赏析卡在左侧时左右各让出一份宽度,谱条保持居中
    const side = narrow.matches ? 24 : $("guide").offsetWidth + 60;
    stripScale = Math.min(Math.min(1240, w - side * 2) / line.sw, (h * 0.27) / line.sh);
    const sw = line.sw * stripScale, sh = line.sh * stripScale, dpr = Math.min(2, devicePixelRatio || 1);
    Object.assign(stripCanvas, { width: Math.round(sw * dpr), height: Math.round(sh * dpr) });
    stripCanvas.style.cssText = `width:${sw}px;height:${sh}px`;
    document.documentElement.style.setProperty("--strip-h", `${Math.round(sh) + 22}px`); // 手机上赏析卡排在谱条下方
    stripCanvas.getContext("2d").drawImage(line.img, 0, line.sy, line.sw, line.sh, 0, 0, stripCanvas.width, stripCanvas.height);
    stripCursor.style.transition = "none";
    stripCursor.style.transform = `translateX(${line.x * stripScale}px)`;
    void stripCursor.offsetWidth;
    stripCursor.style.transition = "";
  } else stripCursor.style.transform = `translateX(${line.x * stripScale}px)`;
}

// ================= 谱纸:把输入区贴到 3D 纸面上 =================
const letter = $("letter");
// 由四个角求透视变换(单应矩阵),写成 CSS matrix3d
function homography(w, h, [[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / det, k = (dx1 * dy3 - dx3 * dy1) / det;
  const m = [(x1 - x0 + g * x1) / w, (y1 - y0 + g * y1) / w, 0, g / w, (x3 - x0 + k * x3) / h, (y3 - y0 + k * y3) / h, 0, k / h, 0, 0, 1, 0, x0, y0, 0, 1];
  return `matrix3d(${m.map((v) => +v.toFixed(9)).join(",")})`;
}
function placeLetter() {
  if (narrow.matches || !hall) return;
  const c = show.paperCorners();
  const width = c[1][0] - c[0][0];
  letter.classList.toggle("placed", width > innerWidth * 0.38); // 镜头走近了,字才浮现
  letter.style.transform = homography(1000, 337.5, c);
}
if (!hall) letter.classList.add("placed");

["平静", "想念一个人", "终于松了口气", "有点累", "特别开心", "说不清"].forEach((word) =>
  $("moodWords").append(el("button", {
    type: "button", textContent: word,
    onclick() {
      const box = $("mood");
      box.value = box.value.trim() ? `${box.value.trimEnd()}\n${word}。` : `${word}。`;
      box.focus();
      syncMood();
    },
  }))
);
const syncMood = () => {
  $("composeBtn").disabled = !$("mood").value.trim();
  $("letterError").textContent = "";
  try {
    sessionStorage.setItem("goldenHall.mood", $("mood").value); // 刷新页面不丢正在写的话
  } catch {}
};
try {
  $("mood").value = sessionStorage.getItem("goldenHall.mood") || "";
} catch {}
$("mood").addEventListener("input", syncMood);
$("mood").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) letter.requestSubmit();
});
syncMood();

// ================= 作曲 =================
let composing = null; // { controller, mood, draft, since, error }
function drawDraft() {
  $("letterWrite").hidden = !!composing;
  $("letterDraft").hidden = !composing;
  $("mood").readOnly = !!composing;
  if (!composing) return;
  const { draft, since, base } = composing;
  const s = Math.round((Date.now() - since) / 1000);
  $("draftTitle").textContent = draft?.title ? zh(draft.title) : base ? "正在想怎么改" : "正在读你写的话";
  $("draftStatus").textContent = !draft?.measures.length ? `Claude 在构思，${s} 秒`
    : draft.fixing ? "回头改几个写错的小节" : draft.writingNotes ? `${draft.measures.length} 小节写完了，正在写节目单` : `写到第 ${draft.measures.length} 小节`;
}
setInterval(() => composing && drawDraft(), 500);

async function compose({ mood, base = null }) {
  if (composing || !mood.trim()) return;
  if (!(await needUser("登录后，写好的曲子会一直存在你的账号里。")) || !(await needKey())) return;
  if (scene !== "letter") goHome();
  const job = (composing = { controller: new AbortController(), mood, base, draft: null, since: Date.now() });
  $("letterError").textContent = "";
  drawDraft();
  drawDots($("draftSketch"), [], { perRow: 8, rows: 3 });
  try {
    const { raw, cost } = await composePiece({
      mood, base: base && { raw: base.raw, mood: base.mood }, signal: job.controller.signal,
      onDraft(draft) {
        job.draft = draft;
        drawDraft();
        drawDots($("draftSketch"), dotsOf(draft.measures), { perRow: 8, rows: 3, total: draft.measures.length });
      },
    });
    const work = { id: Date.now().toString(36), createdAt: Date.now(), mood: base ? `${base.mood}\n\n改写：${mood}` : mood, raw, cost, from: base?.id || null };
    let trouble = "";
    try {
      if (!(await saveWork(work))) trouble = "暂时没连上服务器，这首先存在这台电脑上，下次打开会自动上传";
    } catch (e) {
      trouble = `这首没能保存（${e.status ? e.message : "存储空间已满"}），请先导出乐谱`;
    }
    composing = null;
    if (!base) {
      $("mood").value = "";
      syncMood();
    }
    drawDraft();
    countWorks();
    const present = async () => {
      if (await openWork(work, { autoplay: false })) openProgramme();
      if (trouble) toast(trouble, { ms: 0 });
    };
    if (scene === "letter") present();
    else toast(`《${raw.title}》写好了`, { action: "去听", onAction: present, ms: 0 });
  } catch (e) {
    composing = null;
    drawDraft();
    syncMood();
    if (e.needKey) openKeycard(e.message);
    else if (!e.cancelled) {
      $("letterError").textContent = e.message;
      if (scene !== "letter") toast("曲子没写成：" + e.message, { ms: 9000 });
    }
  }
}
letter.addEventListener("submit", (e) => {
  e.preventDefault();
  compose({ mood: $("mood").value });
});
$("cancelCompose").addEventListener("click", () => composing?.controller.abort());
window.addEventListener("beforeunload", (e) => composing && e.preventDefault()); // 正在写时误关页面会白花钱

// ================= 节目单 =================
function openProgramme() {
  if (!piece?.guide) return;
  const { guide, work } = piece;
  $("pgKind").textContent = zh([work ? `${day(work.createdAt)}的曲子` : null, guide.genre, work?.raw.tonality].filter(Boolean).join(" · "));
  $("pgTitle").textContent = zh(guide.name || piece.name);
  $("pgSub").textContent = guide.subtitle || "";
  $("pgNote").textContent = work ? zh(work.raw.note || "") : "";
  $("pgIntro").textContent = zh(guide.intro);
  $("pgTips").replaceChildren(...guide.tips.flatMap((tip) => {
    const cut = tip.indexOf(":");
    return [el("dt", { textContent: zh(tip.slice(0, cut)) }), el("dd", { textContent: zh(tip.slice(cut + 1)) })];
  }));
  $("pgMood").hidden = !work;
  $("pgMood").open = false;
  $("pgMood").querySelector("p").textContent = work?.mood || "";
  $("pgRevise").hidden = $("pgDelete").hidden = !work;
  $("pgRedo").hidden = !guide.ai;
  $("pgTry").hidden = !!work || !!guide.ai;
  $("reviseForm").hidden = true;
  $("reviseText").value = "";
  $("pgDelete").textContent = "删除";
  const cost = work?.cost ?? guide.cost;
  $("pgCredit").textContent = work ? `由 ${MODEL_LABEL} 作曲，花费约 $${cost.toFixed(2)}。已存进「我的曲子」。`
    : guide.ai ? `赏析由 ${MODEL_LABEL} 根据谱面写成，可能有误，花费约 $${cost.toFixed(2)}。` : "由 Claude 作曲并撰写赏析。你也可以写下自己的一天，让它为你写一首。";
  $("pgListen").textContent = player.state === "started" ? "接着听" : "开始听";
  $("programme").showModal();
  $("programme").scrollTop = 0;
}
$("nowBtn").addEventListener("click", openProgramme);
$("pgListen").addEventListener("click", () => {
  $("programme").close();
  if (player.state !== "started") player.play();
});
$("pgTry").addEventListener("click", () => {
  $("programme").close();
  goHome();
  $("mood").focus({ preventScroll: true });
});
$("pgRevise").addEventListener("click", () => {
  $("reviseForm").hidden = false;
  $("reviseText").focus();
  $("reviseForm").scrollIntoView({ block: "end", behavior: "smooth" });
});
$("reviseForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const mood = $("reviseText").value.trim();
  if (!mood) return $("reviseText").focus();
  if (composing) return toast("上一首还在写，等它写完再改");
  const base = piece.work;
  $("programme").close();
  compose({ mood, base });
});
$("pgRedo").addEventListener("click", () => {
  $("programme").close();
  askGuide();
});
$("pgDelete").addEventListener("click", async (e) => {
  if (e.target.textContent === "删除") return (e.target.textContent = "再点一次，永久删除");
  try {
    await removeWork(piece.work.id);
  } catch (error) {
    return ($("pgCredit").textContent = "没删掉：" + error.message);
  }
  $("programme").close();
  countWorks();
  goHome();
  toast("已删除");
});
const exportScore = () => piece && downloadText(`${piece.name}.musicxml`, piece.xml, "application/vnd.recordare.musicxml+xml");
$("pgExport").addEventListener("click", exportScore);
$("exportBtn").addEventListener("click", exportScore);

// ================= 账号 =================
let accounts = false; // 网站有没有账号系统(本机运行和 GitHub Pages 没有)
let user = null;
let canRegister = true;
let authWaiter = null, registering = false;

async function enter(next) {
  user = next;
  setKeyOwner(user?.id);
  try {
    await openRecords(user, { asGuest: accounts && !user });
  } catch (e) {
    toast("你的记录没能取回来：" + e.message, { ms: 9000 });
  }
  countWorks();
  showAccount();
  const strays = strayCount();
  if (strays) {
    toast(`这台电脑上还有 ${strays} 首没归入账号的曲子`, {
      action: "放进我的账号", ms: 0,
      onAction: () => adoptStrays().then(() => (countWorks(), toast("都放进来了")), (e) => toast("没放完：" + e.message)),
    });
  }
}
const isGuest = () => accounts && !user;
function showAccount() {
  // 游客还没有自己的曲子:第一扇门换成三首示范,先听听 Claude 能写成什么样
  $("firstDoor").dataset.shelf = isGuest() ? "originals" : "works";
  $("firstDoorName").textContent = isGuest() ? "先听三首示范" : "我的曲子";
  const b = $("settingsBtn");
  b.hidden = false;
  b.textContent = !accounts ? "设置" : user ? user.name : "登录";
  $("letterHint").textContent = isGuest() ? "需要登录，并用你自己的 Claude 密钥" : getKey() ? "" : "需要你自己的 Claude 密钥";
}

function showAuth(register, why = "") {
  registering = register && canRegister;
  $("authTitle").textContent = $("authGo").textContent = registering ? "注册" : "登录";
  if (why) $("authWhy").textContent = why;
  $("authSwap").textContent = registering ? "已有账号，去登录" : "没有账号，去注册";
  $("authSwap").hidden = !canRegister;
  $("authPass").autocomplete = registering ? "new-password" : "current-password";
  $("authPass").minLength = registering ? 8 : 0;
  $("authNote").textContent = registering ? "名字 2 到 20 个字，密码至少 8 位。没有邮箱找回，请记好密码；忘了只能找站长重设。" : "";
  $("authError").textContent = "";
}
function openAuth(why) {
  showAuth(false, why || "登录后可以让 Claude 作曲、讲解乐谱，记录跟着账号走。");
  $("authPass").value = "";
  $("authcard").showModal();
  $("authName").focus();
}
/** 没有账号系统或已登录就放行;否则请用户登录 */
const needUser = (why) => {
  if (!accounts || user) return Promise.resolve(true);
  openAuth(why);
  return new Promise((resolve) => (authWaiter = resolve));
};
$("authSwap").addEventListener("click", () => {
  showAuth(!registering);
  $("authName").focus();
});
$("authForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("authGo").disabled = true;
  $("authError").textContent = "";
  try {
    const { user: next } = await api("POST", registering ? "/api/register" : "/api/login", { name: $("authName").value, password: $("authPass").value });
    await enter(next);
    $("authcard").close();
  } catch (error) {
    $("authError").textContent = error.message;
  }
  $("authGo").disabled = false;
});
$("authcard").addEventListener("close", () => {
  $("authPass").value = "";
  authWaiter?.(!!user);
  authWaiter = null;
});

function openAccount() {
  $("accountName").textContent = user ? user.name : "设置";
  $("accountInfo").textContent = `${listWorks().length} 首曲子${user ? "，存在你的账号里，换台设备登录也能听到。" : "，存在这个浏览器里。清除浏览器数据会丢，记得导出。"}`;
  $("accountKey").textContent = getKey() ? (isKeyRemembered() ? "已记在这台电脑上" : "只在这个标签页有效") : "还没有填，填了才能作曲和讲解";
  $("accountKeyBtn").textContent = getKey() ? "更换" : "填写";
  $("passForm").hidden = $("leaveForm").hidden = true;
  $("accountError").textContent = "";
  $("account").showModal();
}
$("settingsBtn").addEventListener("click", () => (accounts && !user ? openAuth() : openAccount()));
$("accountKeyBtn").addEventListener("click", () => {
  $("account").close();
  openKeycard();
});
$("exportAll").addEventListener("click", async () => downloadText("金色大厅的记录.json", await exportRecords(), "application/json"));
$("importAll").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const n = await importRecords(await file.text());
    $("account").close();
    countWorks();
    toast(n ? `导入了 ${n} 首曲子` : "没有新的曲子");
  } catch (error) {
    $("accountError").textContent = error.message;
  }
});
const reveal = (form, input) => () => {
  $("passForm").hidden = $("leaveForm").hidden = true;
  $("accountError").textContent = "";
  $(form).reset();
  $(form).hidden = false;
  $(input).focus();
};
$("changePass").addEventListener("click", reveal("passForm", "passOld"));
$("leaveBtn").addEventListener("click", reveal("leaveForm", "leavePass"));
$("passForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await api("POST", "/api/password", { password: $("passOld").value, next: $("passNew").value });
    $("passForm").reset();
    $("account").close();
    toast("密码改好了，其他设备需要重新登录");
  } catch (error) {
    $("accountError").textContent = error.message;
  }
});
async function signOut() {
  composing?.controller.abort();
  clearKey();
  $("account").close();
  if (scene !== "letter") goHome();
  await enter(null);
}
$("logoutBtn").addEventListener("click", async () => {
  try {
    await api("POST", "/api/logout", {});
    await signOut();
  } catch (error) {
    $("accountError").textContent = error.message;
  }
});
$("leaveForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await api("POST", "/api/account/delete", { password: $("leavePass").value });
    $("leaveForm").reset();
    await signOut();
    toast("账号和记录都删除了");
  } catch (error) {
    $("accountError").textContent = error.message;
  }
});

// ================= 密钥 =================
let keyWaiter = null;
function openKeycard(message = "") {
  $("keyInput").value = "";
  $("keyInput").placeholder = getKey() ? "已保存，填新的会替换" : "sk-ant-…";
  $("keyRemember").checked = !getKey() || isKeyRemembered();
  $("keyClear").hidden = !getKey();
  $("keyError").textContent = message;
  if (!$("keycard").open) $("keycard").showModal();
  $("keyInput").focus();
}
/** 有密钥就直接放行;没有就请用户填,填好返回 true */
const needKey = () => {
  if (getKey()) return Promise.resolve(true);
  openKeycard();
  return new Promise((resolve) => (keyWaiter = resolve));
};
$("keyForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const key = $("keyInput").value.trim();
  if (!/^sk-ant-\S{8,}$/.test(key)) return ($("keyError").textContent = "密钥应以 sk-ant- 开头，请检查是否复制完整。");
  setKey(key, $("keyRemember").checked);
  $("keycard").close();
});
$("keyClear").addEventListener("click", () => {
  clearKey();
  $("keycard").close();
  toast("密钥已清除");
});
$("keycard").addEventListener("close", () => {
  $("keyInput").value = "";
  showAccount();
  keyWaiter?.(!!getKey());
  keyWaiter = null;
});
// ================= 乐谱柜 =================
const PAGE = 80;
const shelves = [
  { id: "works", label: "我的曲子", kind: "covers" },
  { id: "originals", label: "Claude 的示范", kind: "covers", url: "originals/manifest.json" },
  { id: "masters", label: "钢琴名曲", kind: "songs", url: "musetrainer/manifest.json" },
  { id: "songs", label: "流行旋律", kind: "songs", url: "openewld/manifest.json" },
];
const beginner = [
  ["致爱丽丝（入门版）", "贝多芬", "fur-elise"], ["欢乐颂", "贝多芬", "ode-to-joy"], ["小星星", "莫扎特", "twinkle"], ["生日快乐", "希尔姐妹", "happy-birthday"], ["铃儿响叮当", "皮尔庞特", "jingle-bells"],
].map(([title, authors, id]) => ({ title, authors, url: `samples/${id}.musicxml` }));
let shelfId = "masters", shelfLimit = PAGE;

const countWorks = () => ($("worksCount").textContent = listWorks().length || "");
async function loadShelf(s) {
  if (!s.url || s.items || s.loading) return;
  s.loading = true;
  try {
    const res = await fetch(s.url);
    if (!res.ok) throw new Error(res.status);
    s.items = (await res.json()).works;
    if (s.id === "masters") s.items = [...s.items, ...beginner];
  } catch {
    s.failed = true;
  }
  s.loading = false;
  if ($("shelf").open) renderShelf();
}

const cover = (title, sub, dots, onclick) => {
  const canvas = el("canvas");
  const node = el("button", { className: "cover", onclick }, canvas, el("span", { className: "cover-title", textContent: zh(title) }), el("span", { className: "cover-sub", textContent: zh(sub) }));
  requestAnimationFrame(() => drawDots(canvas, dots, { perRow: 6, rows: 4, total: Math.min(24, dots.length ? Math.ceil(dots[dots.length - 1].x + 0.01) : 0) }));
  return node;
};

function renderShelf() {
  const s = shelves.find((x) => x.id === shelfId);
  $("shelfTabs").replaceChildren(...shelves.filter((x) => x.id !== "works" || !isGuest()).map((x) => {
    const b = el("button", { textContent: x.label, onclick: () => openShelf(x.id) });
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", x === s);
    return b;
  }));
  const query = $("shelfSearch").value.trim().toLocaleLowerCase();
  const match = (...words) => !query || words.join(" ").toLocaleLowerCase().includes(query);
  const list = $("shelfList");
  const pick = (action) => () => {
    $("shelf").close();
    action();
  };
  const demos = () => el("div", { className: "covers" }, ...shelves[1].items.filter((x) => match(x.title, x.genres)).map((x) =>
    cover(x.guide.name, x.guide.genre, x.dots.map(([a, y, d, left]) => ({ x: a, y, d, left: !!left })), pick(async () => (await putOnDesk({ name: x.guide.name, by: "Claude", url: x.url, guide: x.guide }, { autoplay: false })) && openProgramme()))
  ));
  if (s.id === "works") {
    const works = listWorks().filter((w) => match(w.raw.title, w.raw.subtitle, w.raw.genre, w.mood));
    const grid = el("div", { className: "covers" }, ...works.map((w) =>
      cover(w.raw.title, `${day(w.createdAt)} · ${w.raw.genre}`, dotsOf(w.raw.measures.slice(0, 24)), pick(async () => (await openWork(w, { autoplay: false })) && openProgramme()))
    ));
    if (!query) grid.append(el("button", { className: "cover cover-blank", onclick: pick(goHome) }, el("span", { className: "cover-title", textContent: works.length ? "再写一首" : "写第一首" }), el("span", { className: "cover-sub", textContent: works.length ? "回到谱纸" : "写好的曲子会一直放在这里" })));
    list.replaceChildren(grid);
    if (!works.length && !query) {
      if (shelves[1].items) list.append(el("p", { className: "shelf-lead", textContent: "还没想好写什么？先听听 Claude 的示范" }), demos());
      else loadShelf(shelves[1]);
    }
    return;
  }
  if (!s.items) {
    loadShelf(s);
    list.replaceChildren(el("p", { className: "shelf-empty", textContent: s.failed ? "这一格没能打开，请检查网络后重试。" : "正在取谱…" }));
    return;
  }
  const items = s.items.filter((x) => match(x.title, x.authors, x.genres || ""));
  if (s.kind === "covers") {
    list.replaceChildren(demos());
    if (!items.length) list.append(el("p", { className: "shelf-empty", textContent: "没有找到。" }));
    return;
  }
  const rows = el("ul", { className: "songs" }, ...items.slice(0, shelfLimit).map((x) => {
    const b = el("button", { onclick: pick(() => putOnDesk({ name: x.title, by: x.authors || "", url: x.url })) }, el("span", { className: "song-title", textContent: x.title }), el("span", { className: "song-by", textContent: x.authors || "佚名" }));
    if (hasGuide(x.url)) b.append(el("span", { className: "song-tag", textContent: "有赏析" }));
    return el("li", {}, b);
  }));
  list.replaceChildren(rows);
  if (!items.length) list.append(el("p", { className: "shelf-empty", textContent: "没有找到。换个词，或者上传自己的谱子。" }));
  if (items.length > shelfLimit) list.append(el("button", { className: "quiet shelf-more", textContent: `再看 ${Math.min(PAGE, items.length - shelfLimit)} 首`, onclick: () => ((shelfLimit += PAGE), renderShelf()) }));
}
function openShelf(id) {
  const fresh = !$("shelf").open;
  if (fresh || id !== shelfId) {
    shelfLimit = PAGE;
    $("shelfSearch").value = "";
  }
  shelfId = id;
  if (fresh) $("shelf").showModal();
  renderShelf();
  $("shelfList").scrollTop = 0;
}
document.querySelectorAll("[data-shelf]").forEach((b) => b.addEventListener("click", () => openShelf(b.dataset.shelf)));
$("shelfSearch").addEventListener("input", () => ((shelfLimit = PAGE), renderShelf()));
$("fileInput").addEventListener("click", (e) => {
  if (!accounts || user) return;
  e.preventDefault();
  $("shelf").close();
  needUser("上传自己的乐谱，需要先登录。").then((ok) => ok && openShelf(shelfId));
});
$("fileInput").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  $("shelf").close();
  const source = { name: file.name.replace(/\.(musicxml|xml|mxl)$/i, ""), by: "" };
  if (/\.mxl$/i.test(file.name)) source.mxlBuffer = await file.arrayBuffer();
  else source.xml = await file.text();
  e.target.value = "";
  putOnDesk(source);
});

// 弹层:点背景或叉号关闭
document.querySelectorAll("dialog").forEach((d) => {
  d.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) return d.close();
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
  });
});

// ================= 控件 =================
// 鼠标点过的按钮不留焦点,空格始终是播放 / 踏板;键盘操作不受影响
document.addEventListener("click", (e) => e.detail > 0 && !e.target.closest("dialog") && e.target.closest("button")?.blur());
$("homeBtn").addEventListener("click", () => scene !== "letter" && goHome());
$("playBtn").addEventListener("click", toggle);
$("guideAsk").addEventListener("click", askGuide);
$("guideCancel").addEventListener("click", () => waiting.get(piece?.key)?.controller.abort());
$("freeBtn").addEventListener("click", () => {
  setScene("free");
  player.ready();
});
$("viewBtn").addEventListener("click", () => {
  const names = Object.keys(views);
  setPlayView(names[(names.indexOf(playView) + 1) % names.length]);
});
$("guideBtn").addEventListener("click", (e) => {
  const on = e.currentTarget.getAttribute("aria-pressed") !== "true";
  e.currentTarget.setAttribute("aria-pressed", on);
  document.body.classList.toggle("no-guide", !on);
});
$("moreBtn").addEventListener("click", () => {
  $("more").hidden = !$("more").hidden;
  $("moreBtn").setAttribute("aria-expanded", !$("more").hidden);
});
document.addEventListener("pointerdown", (e) => {
  if ($("more").hidden || e.target.closest("#more, #moreBtn")) return;
  $("more").hidden = true;
  $("moreBtn").setAttribute("aria-expanded", "false");
});

const seekTo = (e) => {
  const r = $("seek").getBoundingClientRect();
  if (piece) playFrom(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * player.duration);
};
$("seek").addEventListener("click", seekTo);
$("seek").addEventListener("keydown", (e) => {
  const step = { ArrowRight: 5, ArrowLeft: -5 }[e.key];
  if (!step || !piece) return;
  e.preventDefault();
  e.stopPropagation();
  playFrom(Math.max(0, player.time() + step));
});

let tempoTimer = null, tempoFrom = null;
$("tempo").addEventListener("input", (e) => {
  const at = player.time(), playing = player.state === "started";
  $("tempoOut").textContent = `${e.target.value}%`;
  if (playing || tempoFrom !== null) {
    if (tempoFrom === null) tempoFrom = at; // 拖动期间记住位置,松手后用新速度接着弹
    if (playing) player.pause();
    clearTimeout(tempoTimer);
    tempoTimer = setTimeout(() => {
      const t = tempoFrom;
      tempoFrom = null;
      playFrom(t);
    }, 160);
  } else if (player.state === "paused") player.stop();
  player.setRate(e.target.value / 100);
  tick();
});
$("reverb").addEventListener("change", (e) => player.setReverb(e.target.checked));
$("glow").addEventListener("change", (e) => keyboard.setGlow?.(e.target.checked));
$("names").addEventListener("change", (e) => keyboard.setShowLabels(e.target.checked));
$("stripOn").addEventListener("change", (e) => (stripPref = e.target.checked));
$("handsOn").addEventListener("change", (e) => show?.setHandsVisible(e.target.checked));
$("fullBtn").addEventListener("click", () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}));
(hall?.skinTones || []).forEach((t, i) => {
  const b = el("button", { title: `肤色：${t.label}` });
  b.style.background = `#${t.hex.toString(16).padStart(6, "0")}`;
  b.setAttribute("aria-label", b.title);
  b.setAttribute("aria-pressed", i === 0);
  b.addEventListener("click", () => {
    show.setTone(t.hex);
    $("skin").querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x === b));
  });
  $("skin").append(b);
});

// 点 3D 谱纸上的音符,从那里开始弹
if (hall) {
  let downAt = null;
  $("stage3d").addEventListener("pointerdown", (e) => (downAt = [e.clientX, e.clientY]), true);
  $("stage3d").addEventListener("click", (e) => {
    if (scene !== "playing" || !downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;
    const spot = hall.pickPaper(e);
    const t = spot && paper.timeAt(spot);
    if (t !== null && t !== undefined) playFrom(t);
  });
}

// ================= 自由弹奏 =================
keyboard.setInteractive((m) => player.noteOn(m), (m) => player.noteOff(m));
const press = keyboard.userHighlight || keyboard.highlight;
const KEYS = {};
"KeyZ KeyS KeyX KeyD KeyC KeyV KeyG KeyB KeyH KeyN KeyJ KeyM Comma KeyL Period Semicolon Slash".split(" ").forEach((c, i) => (KEYS[c] = i));
"KeyQ Digit2 KeyW Digit3 KeyE KeyR Digit5 KeyT Digit6 KeyY Digit7 KeyU KeyI Digit9 KeyO Digit0 KeyP BracketLeft Equal BracketRight".split(" ").forEach((c, i) => (KEYS[c] = i + 12));
let octave = 0;
const down = new Map();
const busy = (e) => e.target.closest?.("input, textarea, select, dialog") || document.querySelector("dialog[open]") || e.ctrlKey || e.metaKey || e.altKey;
window.addEventListener("keydown", (e) => {
  if (busy(e)) return;
  if (e.code === "Escape" && scene !== "letter") return goHome();
  if (e.code === "Space") {
    if (e.target.closest?.("button")) return;
    e.preventDefault();
    if (e.repeat) return;
    if (scene === "playing") toggle();
    else player.setPedal(true);
    return;
  }
  if (scene === "free" && (e.code === "ArrowLeft" || e.code === "ArrowRight")) {
    octave = Math.max(-3, Math.min(3, octave + (e.code === "ArrowRight" ? 1 : -1)));
    toast(`电脑键盘从 ${noteName(48 + octave * 12)} 开始`, { ms: 1500 });
    return;
  }
  const midi = 48 + octave * 12 + KEYS[e.code];
  if (scene === "letter" || e.repeat || !(midi >= 21 && midi <= 108) || down.has(e.code)) return;
  down.set(e.code, midi);
  press(midi, true);
  keyboard.flashLabel(midi);
  player.noteOn(midi, 0.75);
});
const lift = (code) => {
  const midi = down.get(code);
  if (midi === undefined) return;
  down.delete(code);
  press(midi, false);
  player.noteOff(midi);
};
window.addEventListener("keyup", (e) => (e.code === "Space" ? player.setPedal(false) : lift(e.code)));
window.addEventListener("blur", () => {
  [...down.keys()].forEach(lift);
  player.setPedal(false);
});

// ================= 开场 =================
api("GET", "/api/session")
  .then(
    (s) => {
      accounts = true;
      canRegister = s.registration;
      document.body.classList.add("has-accounts");
      return enter(s.user);
    },
    () => enter(null) // 没有服务器接口:本机模式
  );
keyboard.setShowLabels(false);
if (show) {
  show.setClock(() => ({ t: player.time(), rate: player.rate, state: player.state }));
  hall.setPerformance(true);
  paper.blank();
  setPlayView("pianist");
  show.enter().catch((e) => {
    console.warn("双手模型加载失败:", e);
    toast("演奏者的手没能加载，琴声和谱子不受影响");
  });
  show.setView("home");
} else {
  $("viewBtn").hidden = $("skinRow").hidden = true;
}
requestAnimationFrame(loop);


