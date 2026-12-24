// 从网页直接调用 Claude API:密钥管理、SDK 载入、结构化输出、错误说明。
// 密钥由用户自己填写,只存在本机浏览器,请求从浏览器直接发往 api.anthropic.com,不经过任何中间服务器。

const SDK_URL = "https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.25.0/+esm";
export const MODEL = "claude-opus-5-6";
export const MODEL_LABEL = "Claude Opus 5.6";
const PRICE = { input: 4 / 1e6, output: 20 / 1e6 }; // 美元 / token
let KEY_SLOT = "goldenHall.claudeKey";
/** 有账号时每人一个格子:同一台电脑换人登录,用不到别人的密钥 */
export const setKeyOwner = (userId) => (KEY_SLOT = userId ? `goldenHall.u${userId}.claudeKey` : "goldenHall.claudeKey");

const store = (area) => {
  try {
    return globalThis[area];
  } catch {
    return null; // 浏览器禁用了本地存储
  }
};
export const getKey = () => store("localStorage")?.getItem(KEY_SLOT) || store("sessionStorage")?.getItem(KEY_SLOT) || "";
export const isKeyRemembered = () => !!store("localStorage")?.getItem(KEY_SLOT);
export function clearKey() {
  store("localStorage")?.removeItem(KEY_SLOT);
  store("sessionStorage")?.removeItem(KEY_SLOT);
}
export function setKey(key, remember) {
  clearKey();
  store(remember ? "localStorage" : "sessionStorage")?.setItem(KEY_SLOT, key.trim());
}

/** 可以直接给用户看的错误;needKey = 需要重新填写密钥;cancelled = 用户自己取消的 */
export class AiError extends Error {
  constructor(message, { needKey = false, cancelled = false } = {}) {
    super(message);
    Object.assign(this, { needKey, cancelled });
  }
}

let sdkPromise = null;
function loadSdk() {
  sdkPromise ??= import(SDK_URL).catch(() => {
    sdkPromise = null;
    throw new AiError("调用 Claude 的组件没能下载，请检查网络后再试。");
  });
  return sdkPromise;
}

function explain(error, sdk) {
  if (error instanceof AiError) return error;
  if (error instanceof sdk.APIUserAbortError) return new AiError("已取消。", { cancelled: true });
  if (error instanceof sdk.AuthenticationError) return new AiError("密钥无效或已停用，请重新填写。", { needKey: true });
  if (error instanceof sdk.PermissionDeniedError) return new AiError(`这个密钥不能使用 ${MODEL_LABEL}，请到 Claude Console 检查权限。`, { needKey: true });
  if (error instanceof sdk.RateLimitError) return new AiError("请求太频繁，过一会儿再试。");
  if (error instanceof sdk.BadRequestError) {
    return new AiError(/credit balance/i.test(error.message) ? "这个账户的 API 余额不足，请到 Claude Console 充值后再试。" : "Claude 没有接受这次请求：" + error.message);
  }
  if (error instanceof sdk.APIConnectionError) return new AiError("连不上 api.anthropic.com，请检查网络或代理。");
  if (error instanceof sdk.APIError) return new AiError(`Claude 服务暂时出错（${error.status || "未知"}），请稍后再试。`);
  if (error instanceof SyntaxError) return new AiError("返回的内容不完整，请再试一次。");
  return new AiError("生成失败：" + error.message);
}

/**
 * 发一次请求,拿回符合 schema 的 JSON。
 * onText(snapshot) 在流式输出时持续回调;返回 { data, content, cost }(content 用于接着对话)
 */
export async function askJson({ system, messages, schema, effort = "medium", maxTokens = 32000, onText, signal }) {
  const apiKey = getKey();
  if (!apiKey) throw new AiError("还没有填写 Claude API 密钥。", { needKey: true });
  const sdk = await loadSdk();
  try {
    // 用户自带密钥、从自己的浏览器发出,所以允许在浏览器环境使用
    const client = new sdk.Anthropic({ apiKey, dangerouslyAllowBrowser: true });
    const stream = client.beta.messages.stream(
      {
        model: MODEL,
        max_tokens: maxTokens,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default", // 万一被安全分类器误拦,由服务端自动换模型重试
        system,
        output_config: { effort, format: { type: "json_schema", schema } },
        messages,
      },
      { signal }
    );
    if (onText) stream.on("text", (_, snapshot) => onText(snapshot));
    const message = await stream.finalMessage();
    if (message.stop_reason === "refusal") throw new AiError("Claude 没有接受这次请求，换个说法试试。");
    if (message.stop_reason !== "end_turn") throw new AiError("这次没有写完，请再试一次。");
    const json = message.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    const u = message.usage;
    const cost = (u.input_tokens + (u.cache_creation_input_tokens || 0)) * PRICE.input + u.output_tokens * PRICE.output;
    return { data: JSON.parse(json), content: message.content, cost };
  } catch (error) {
    throw explain(error, sdk);
  }
}

export const text = (description) => (description ? { type: "string", description } : { type: "string" });
export const integer = (description) => (description ? { type: "integer", description } : { type: "integer" });
export const list = (items) => ({ type: "array", items });
export const object = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
