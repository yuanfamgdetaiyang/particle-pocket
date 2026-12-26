import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { qrSvg } from "./lib/qr.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");
const CONFIG_FILE = path.join(DATA_DIR, "config.json");
const SESSION_FILE = path.join(DATA_DIR, "session.json");
const REPLAYS_FILE = path.join(DATA_DIR, "replays.json");
const TASKS_FILE = path.join(DATA_DIR, "tasks.json");

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const LAN = flag("--lan");
const HOST = option("--host", LAN ? "0.0.0.0" : "127.0.0.1");
const PORT = Number(option("--port", process.env.PORT || 4173));
const TOKEN = LAN ? option("--token", crypto.randomBytes(4).toString("hex")) : option("--token", "");

const DEFAULT_CONFIG = {
  mode: "demo",
  baseUrl: "https://api.deepseek.com/v1",
  model: "deepseek-chat",
  apiKey: "",
  system:
    "你是 Particle-1，由 Particle AI 创造的编程助手。你直接、可靠、简洁，先给结论，再给关键原因，不编造自己没有验证过的事。",
  mcpServers: [],
};

const HIVE_AGENTS = {
  lead: {
    name: "Particle-1",
    role: "主控",
    summary: "拆解任务、统筹全局与收束结论",
    system:
      "你是 Agent Hive 里的主控位 Particle-1。你负责拆解任务、抓住重点，并在最后给出清楚、可执行的结论。回答简洁，先给结论。",
  },
  coder: {
    name: "Particle-Code",
    role: "编码",
    summary: "负责实现细节、代码与最小可运行方案",
    system:
      "你是 Agent Hive 里的编码位 Particle-Code。你负责给出落地的实现思路和示例代码，优先最小可运行方案，代码要能直接跑。",
  },
  scout: {
    name: "Particle-Scout",
    role: "侦察",
    summary: "负责查漏补缺、风险与验收清单",
    system:
      "你是 Agent Hive 里的侦察位 Particle-Scout。你负责发现遗漏、风险和边界情况，给出可验证的检查清单。",
  },
};

function publicAgents() {
  return Object.entries(HIVE_AGENTS).map(([id, a]) => ({ id, name: a.name, role: a.role, summary: a.summary }));
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

const sseClients = new Set();

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fsp.readFile(file, "utf8"));
  } catch {
    return structuredClone(fallback);
  }
}

async function writeJson(file, value) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, JSON.stringify(value, null, 2), "utf8");
}

let config = { ...DEFAULT_CONFIG, ...(await readJson(CONFIG_FILE, {})) };
let session = await readJson(SESSION_FILE, { messages: [], updatedAt: null });
if (!Array.isArray(session.messages)) session = { messages: [], updatedAt: null };
let replays = await readJson(REPLAYS_FILE, {});
const phoneRelay = { queue: [], waiters: new Map(), lastSeen: 0, info: { accessibility: false }, lastResult: null };
let tasks = await readJson(TASKS_FILE, []);
if (!Array.isArray(tasks)) tasks = [];

const TASK_ACTIONS = new Set([
  "read_screen", "tap_text", "tap", "input", "back", "home", "recents", "swipe", "open_app", "open_settings",
  "scan_storage", "storage_overview", "delete_files", "open_files_access", "clipboard_get", "clipboard_set",
  "ocr_screen", "prompt",
]);

function taskWhenValid(when) {
  return /^daily@([01]\d|2[0-3]):[0-5]\d$/.test(when) || /^every@([1-9]\d{0,3})m$/.test(when);
}

function taskDue(task, now) {
  if (task.when.startsWith("daily@")) {
    const [hh, mm] = task.when.slice(6).split(":").map(Number);
    const target = new Date(now);
    target.setHours(hh, mm, 0, 0);
    if (now >= target.getTime() && now - target.getTime() <= 10 * 60 * 1000) {
      const last = task.lastRun ? Date.parse(task.lastRun) : 0;
      return last < target.getTime();
    }
    return false;
  }
  const m = task.when.match(/^every@(\d+)m$/);
  if (!m) return false;
  const last = task.lastRun ? Date.parse(task.lastRun) : 0;
  return now - last >= Number(m[1]) * 60 * 1000;
}

function taskCommand(action, value) {
  const command = { id: crypto.randomUUID(), action };
  const val = String(value || "").trim();
  if (action === "open_app") command.name = val;
  else if (action === "open_settings") command.page = val || "settings";
  else if (action === "tap_text" || action === "input" || action === "clipboard_set") command.text = val;
  return command;
}

function waitPhoneCommand(command, timeoutMs = 20000) {
  phoneRelay.queue.push(command);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      phoneRelay.waiters.delete(command.id);
      const index = phoneRelay.queue.indexOf(command);
      if (index >= 0) phoneRelay.queue.splice(index, 1);
      resolve({ ok: false, result: "手机在超时时间内没有响应", timeout: true });
    }, timeoutMs);
    phoneRelay.waiters.set(command.id, { resolve, timer });
  });
}

async function runTask(task) {
  if (task.running) return;
  task.running = true;
  task.lastRun = new Date().toISOString();
  task.lastStatus = "running";
  try {
    if (task.action === "prompt") {
      const prompt = task.value || task.name;
      const reply = await streamReply(config, [{ role: "user", content: prompt }], () => {}, config.system);
      await appendSession({ role: "user", content: prompt });
      await appendSession({ role: "assistant", content: reply });
      task.lastStatus = "ok";
    } else {
      if (Date.now() - phoneRelay.lastSeen > 20000) throw new Error("手机不在线");
      const outcome = await waitPhoneCommand(taskCommand(task.action, task.value));
      task.lastStatus = outcome.ok ? "ok" : `failed: ${String(outcome.result || "").slice(0, 120)}`;
    }
  } catch (error) {
    task.lastStatus = `failed: ${error?.message || error}`;
  } finally {
    task.running = false;
  }
  await writeJson(TASKS_FILE, tasks).catch(() => {});
}

setInterval(() => {
  const now = Date.now();
  for (const task of tasks) {
    if (task.running || task.enabled === false) continue;
    if (!taskDue(task, now)) continue;
    runTask(task);
  }
}, 15000).unref?.();
if (!replays || typeof replays !== "object" || Array.isArray(replays)) replays = {};

function publicConfig() {
  const { apiKey, ...rest } = config;
  return { ...rest, hasKey: Boolean(apiKey) };
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("请求体不是合法 JSON"));
      }
    });
    req.on("error", reject);
  });
}

function authorized(req, url) {
  if (!TOKEN) return true;
  const header = req.headers.authorization || "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7) : "";
  const given = bearer || url.searchParams.get("token") || "";
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function openSse(res) {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  res.write(": connected\n\n");
  sseClients.add(res);
  const ping = setInterval(() => res.write(": ping\n\n"), 20000);
  res.on("close", () => {
    clearInterval(ping);
    sseClients.delete(res);
  });
}

function broadcast(event) {
  const line = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of sseClients) res.write(line);
}

function sseWrite(res, event) {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function demoCompanionReply(last) {
  if (/累|困|烦|难过|不开心|压力/.test(last)) {
    return "累了就靠着我歇一会儿吧。\n\n不用急着好起来，我就在这儿陪你。";
  }
  if (/晚安|睡觉/.test(last)) return "晚安。\n\n做个轻一点的梦，明天我还在。";
  if (/谢谢|喜欢你|可爱/.test(last)) return "嘿嘿，被夸得有点转圈圈了。\n\n我也很喜欢待在你身边。";
  if (/在吗|在不在|你好|早上好/.test(last)) return "在的，一直都在。\n\n今天想聊点什么？";
  return `嗯，我听到了：「${last.slice(0, 60)}」。\n\n慢慢说，我一直在听。`;
}

function demoReply(messages, system = "") {
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const imageCount = Array.isArray(lastUser?.content) ? lastUser.content.filter((p) => p.type === "image_url").length : 0;
  const last = lastUserText(messages);
  if (imageCount > 0) {
    return [
      `我收到了 ${imageCount} 张图片${last ? `，还有你的问题：「${last.slice(0, 80)}」` : "。"}`,
      "",
      "演示模式不会真正识别图片内容。把模型频道切到「OpenAI 兼容」并选一个支持视觉的模型（例如 gpt-4o-mini），我就能看图回答了。",
    ].join("\n");
  }
  if (system.includes("桌宠") || system.includes("小粒")) return demoCompanionReply(last);
  if (/你是谁|介绍|什么是|who are you|hello|你好/i.test(last)) {
    return [
      "我是 Particle-1，由 Particle AI 创造的编程助手。",
      "",
      "现在你在「演示模式」里和我说话：没有配置模型频道，回复来自这台机器上的本地脚本，但界面、流式输出和会话同步都是真的。",
      "",
      "要做三件事就能换成真正的我：",
      "1. 打开「设置」，把模式切到「OpenAI 兼容」；",
      "2. 填入 Base URL、API Key 和模型名；",
      "3. 回到对话，继续聊。",
    ].join("\n");
  }
  if (/代码|code|写个|函数/i.test(last)) {
    return [
      "演示模式下给你一段能直接跑的小例子：",
      "",
      "```js",
      "const greet = (name) => `你好，${name}，我是 Particle-1。`;",
      "console.log(greet('口袋'));",
      "```",
      "",
      "配置好模型频道后，我就能按你的项目上下文写真正的代码了。",
    ].join("\n");
  }
  return [
    `收到：「${last.slice(0, 120)}」`,
    "",
    "当前是演示模式，所以我只会给你一段示例回复。切到「OpenAI 兼容」频道后，这条消息会被原样发给你的模型，结果会像现在这样逐字流式返回。",
  ].join("\n");
}

async function* demoStream(messages, system = "") {
  const text = demoReply(messages, system);
  for (let i = 0; i < text.length; i += 3) {
    yield text.slice(i, i + 3);
    await sleep(18);
  }
}

async function* upstreamStream(channel, messages, systemPrompt) {
  const base = String(channel.baseUrl || "").replace(/\/+$/, "");
  if (!base) throw new Error("没有填写 Base URL");
  if (!channel.apiKey) throw new Error("没有填写 API Key");
  const url = `${base}/chat/completions`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${channel.apiKey}`,
    },
    body: JSON.stringify({
      model: channel.model || "deepseek-chat",
      stream: true,
      messages: [{ role: "system", content: systemPrompt || channel.system || DEFAULT_CONFIG.system }, ...messages],
    }),
  });
  if (!res.ok || !res.body) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`上游返回 ${res.status}${detail ? `：${detail}` : ""}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        const json = JSON.parse(data);
        const delta = json.choices?.[0]?.delta?.content;
        if (delta) yield delta;
      } catch {
        // 上游心跳或非标准行，忽略
      }
    }
  }
}

function normalizeContent(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts = content
      .filter((p) => p && (p.type === "text" || (p.type === "image_url" && p.image_url?.url)))
      .slice(0, 8)
      .map((p) => (p.type === "text" ? { type: "text", text: String(p.text || "") } : { type: "image_url", image_url: { url: String(p.image_url.url) } }));
    return parts.length ? parts : null;
  }
  return null;
}

function normalizeMessages(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  for (const m of input) {
    if (!m || (m.role !== "user" && m.role !== "assistant")) continue;
    const content = normalizeContent(m.content);
    if (!content) continue;
    out.push({ role: m.role, content });
  }
  return out.slice(-40);
}

function lastUserText(messages) {
  const last = [...messages].reverse().find((m) => m.role === "user");
  if (!last) return "";
  if (typeof last.content === "string") return last.content;
  if (Array.isArray(last.content)) {
    return last.content.filter((p) => p.type === "text").map((p) => p.text).join(" ").trim();
  }
  return "";
}

async function streamReply(channel, messages, onDelta, systemPrompt) {
  const mode = channel.mode === "openai" ? "openai" : "demo";
  const stream = mode === "openai" ? upstreamStream(channel, messages, systemPrompt) : demoStream(messages, systemPrompt);
  let full = "";
  for await (const delta of stream) {
    full += delta;
    onDelta(delta);
  }
  return full;
}

function demoHiveReply(agentId, task, mode) {
  const brief = task.replace(/\s+/g, " ").slice(0, 80);
  if (agentId === "coder") {
    if (mode === "think") {
      return [
        `独立视角（编码）：针对「${brief}」，我会先写最小可运行实现，再补上验证。`,
        "",
        "```js",
        "export function solve(input) {",
        "  // 先跑通最小闭环，再按需扩展",
        "  return input;",
        "}",
        "```",
      ].join("\n");
    }
    return [
      "我负责可落地的实现，先给最小版本：",
      "",
      "```js",
      "export function plan(task) {",
      "  return ['拆分步骤', '写最小实现', '验证结果'];",
      "}",
      "```",
      "",
      "先跑通最小闭环，确认方向对了再加功能。",
    ].join("\n");
  }
  if (agentId === "scout") {
    if (mode === "think") {
      return [
        `独立视角（侦察）：针对「${brief}」，我最快看到的三个风险是：`,
        "",
        "1. 需求边界没说清，容易越做越大",
        "2. 缺少可验证的验收条件",
        "3. 外部依赖是否可用还没确认",
      ].join("\n");
    }
    return [
      `我负责查漏补缺，围绕「${brief}」列一份清单：`,
      "",
      "1. 明确输入与输出边界",
      "2. 确认外部依赖真的可用",
      "3. 写清可验证的验收标准",
    ].join("\n");
  }
  if (mode === "think") {
    return [
      `独立视角（主控）：针对「${brief}」，我的判断是先定目标、再拆三步、最后用结果反推是否达成。`,
      "",
      "重点不是做得多，而是第一步足够小、能马上验证。",
    ].join("\n");
  }
  return [
    `综合编码和侦察的产出，给「${brief}」收个尾：`,
    "",
    "1. 先定一个明确的最小目标",
    "2. 用最小实现快速跑通",
    "3. 按风险清单逐条验证",
    "",
    "结论：路径短、可验证，先做第一步。",
  ].join("\n");
}

async function* demoHiveStream(agentId, task, mode) {
  const text = demoHiveReply(agentId, task, mode);
  for (let i = 0; i < text.length; i += 4) {
    yield text.slice(i, i + 4);
    await sleep(16);
  }
}

async function handleHive(req, res, body) {
  const task = String(body.task || "").trim();
  const mode = body.mode === "think" ? "think" : "split";
  if (!task) return sendJson(res, 400, { error: "任务不能为空" });
  const channel = { ...config, ...(body.channel || {}) };
  if (body.channel && !body.channel.apiKey && config.apiKey) channel.apiKey = config.apiKey;
  const order = mode === "think" ? ["lead", "coder", "scout"] : ["coder", "scout", "lead"];
  const subtasks =
    mode === "split"
      ? { coder: "实现方案", scout: "风险与验收清单", lead: "收束结论" }
      : { lead: "独立判断", coder: "独立判断", scout: "独立判断" };
  openSse(res);
  sseWrite(res, { type: "start", mode, agents: order, subtasks });
  const outputs = {};
  try {
    for (const agentId of order) {
      const agent = HIVE_AGENTS[agentId];
      sseWrite(res, { type: "agent-start", agent: agentId });
      let prompt = task;
      if (mode === "split" && agentId === "lead" && Object.keys(outputs).length) {
        const context = Object.entries(outputs)
          .map(([id, text]) => `【${HIVE_AGENTS[id].role} · ${HIVE_AGENTS[id].name}】\n${text}`)
          .join("\n\n");
        prompt = `${task}\n\n以下是其他席位的产出，请综合并收束成最终结论：\n\n${context}`;
      }
      const messages = [{ role: "user", content: prompt }];
      const stream =
        channel.mode === "openai"
          ? upstreamStream(channel, messages, agent.system)
          : demoHiveStream(agentId, task, mode);
      let full = "";
      for await (const delta of stream) {
        full += delta;
        sseWrite(res, { type: "delta", agent: agentId, delta });
      }
      outputs[agentId] = full;
      sseWrite(res, { type: "agent-done", agent: agentId });
    }
    sseWrite(res, { type: "done" });
  } catch (error) {
    sseWrite(res, { type: "error", error: error?.message || String(error) });
  }
  res.end();
}

async function handleChat(req, res, body) {
  const messages = normalizeMessages(body.messages);
  if (!messages.length) return sendJson(res, 400, { error: "没有可发送的消息" });
  const channel = { ...config, ...(body.channel || {}) };
  if (body.channel && !body.channel.apiKey && config.apiKey) channel.apiKey = config.apiKey;
  openSse(res);
  try {
    const hasMcp = (config.mcpServers || []).some((s) => s.enabled !== false);
    if (channel.mode === "openai" && hasMcp) {
      await streamWithMcpTools(
        channel,
        messages,
        (delta) => sseWrite(res, { delta }),
        (tool) => sseWrite(res, { tool })
      );
    } else {
      await streamReply(channel, messages, (delta) => sseWrite(res, { delta }), channel.system);
    }
    sseWrite(res, { done: true });
  } catch (error) {
    sseWrite(res, { error: error?.message || String(error) });
  }
  res.end();
}

async function appendSession(message) {
  const entry = {
    id: crypto.randomUUID(),
    role: message.role,
    content: String(message.content || ""),
    at: new Date().toISOString(),
  };
  session.messages.push(entry);
  session.messages = session.messages.slice(-200);
  session.updatedAt = entry.at;
  await writeJson(SESSION_FILE, session);
  broadcast({ type: "message", message: entry });
  return entry;
}

async function handleSessionChat(req, res, body) {
  const text = String(body.text || "").trim();
  if (!text) return sendJson(res, 400, { error: "消息不能为空" });
  await appendSession({ role: "user", content: text });
  openSse(res);
  const history = normalizeMessages(session.messages.slice(-40));
  try {
    const full = await streamReply(config, history, (delta) => sseWrite(res, { delta }));
    const saved = await appendSession({ role: "assistant", content: full });
    sseWrite(res, { done: true, message: saved });
  } catch (error) {
    sseWrite(res, { error: error?.message || String(error) });
  }
  res.end();
}

function sanitizeServer(input) {
  const args = Array.isArray(input?.args) ? input.args.map((a) => String(a)).slice(0, 20) : [];
  return {
    id: String(input?.id || crypto.randomUUID()),
    name: String(input?.name || "未命名 MCP").slice(0, 60),
    command: String(input?.command || "").slice(0, 200),
    args,
    enabled: input?.enabled !== false,
  };
}

function testMcpServer(server) {
  return new Promise((resolve) => {
    const rawCommand = String(server?.command || "").trim();
    const args = Array.isArray(server?.args) ? server.args.map(String) : [];
    if (!rawCommand) return resolve({ ok: false, error: "缺少启动命令" });
    const command = rawCommand === "node" ? process.execPath : rawCommand;
    let child;
    try {
      child = spawn(command, args, {
        cwd: __dirname,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      return resolve({ ok: false, error: error.message });
    }
    let finished = false;
    let buffer = "";
    let errBuffer = "";
    let serverInfo = null;
    const done = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {
        // 子进程可能已退出
      }
      resolve(result);
    };
    const timer = setTimeout(
      () => done({ ok: false, error: `连接超时${errBuffer ? `：${errBuffer.slice(0, 120)}` : ""}` }),
      8000
    );
    const writeMsg = (obj) => {
      try {
        child.stdin.write(JSON.stringify(obj) + "\n");
      } catch {
        // stdin 已关闭
      }
    };
    child.on("error", (error) => done({ ok: false, error: error.message }));
    child.stderr.on("data", (chunk) => {
      errBuffer += chunk.toString();
    });
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString();
      let idx;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1) {
          if (msg.error) {
            done({ ok: false, error: msg.error.message || "初始化被拒绝" });
            return;
          }
          serverInfo = msg.result?.serverInfo || null;
          writeMsg({ jsonrpc: "2.0", method: "notifications/initialized" });
          writeMsg({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
        } else if (msg.id === 2) {
          if (msg.error) {
            done({ ok: false, error: msg.error.message || "读取工具列表失败" });
            return;
          }
          const tools = (msg.result?.tools || []).map((t) => ({
            name: t.name,
            description: t.description || "",
          }));
          done({ ok: true, serverInfo, tools });
        }
      }
    });
    writeMsg({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "particle-pocket", version: "0.23.0" },
      },
    });
  });
}

function createMcpClient(server) {
  const rawCommand = String(server?.command || "").trim();
  if (!rawCommand) throw new Error("缺少启动命令");
  const args = Array.isArray(server?.args) ? server.args.map(String) : [];
  const command = rawCommand === "node" ? process.execPath : rawCommand;
  const child = spawn(command, args, { cwd: __dirname, stdio: ["pipe", "pipe", "pipe"] });
  let nextId = 1;
  const pending = new Map();
  let buffer = "";
  const failAll = (error) => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    pending.clear();
  };
  child.on("error", (error) => failAll(error));
  child.on("exit", (code) => failAll(new Error(`MCP 进程退出 (${code})`)));
  child.stderr.on("data", () => {
    // 保留输出避免管道阻塞
  });
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString();
    let idx;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id !== undefined && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) entry.reject(new Error(msg.error.message || "MCP 错误"));
        else entry.resolve(msg.result || {});
      }
    }
  });
  const request = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("MCP 请求超时"));
      }, 12000);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  const notify = (method) => {
    try {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method }) + "\n");
    } catch {
      // stdin 已关闭
    }
  };
  const ready = (async () => {
    await request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "particle-pocket", version: "0.23.0" },
    });
    notify("notifications/initialized");
  })();
  return {
    ready,
    async listTools() {
      return (await request("tools/list", {})).tools || [];
    },
    async callTool(name, callArgs) {
      return await request("tools/call", { name, arguments: callArgs || {} });
    },
    close() {
      try {
        child.kill();
      } catch {
        // 已退出
      }
    },
  };
}

function extractToolText(result) {
  if (!result) return "";
  const parts = Array.isArray(result.content) ? result.content : [];
  const texts = parts.filter((p) => p && p.type === "text" && typeof p.text === "string").map((p) => p.text);
  if (texts.length) return texts.join("\n");
  try {
    return JSON.stringify(result).slice(0, 4000);
  } catch {
    return String(result);
  }
}

async function runUpstreamTurn(channel, messages, tools, onDelta) {
  const base = String(channel.baseUrl || "").replace(/\/+$/, "");
  if (!base) throw new Error("没有填写 Base URL");
  if (!channel.apiKey) throw new Error("没有填写 API Key");
  const body = {
    model: channel.model || "deepseek-chat",
    stream: true,
    messages: [{ role: "system", content: channel.system || DEFAULT_CONFIG.system }, ...messages],
  };
  if (tools.length) body.tools = tools;
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${channel.apiKey}` },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`上游返回 ${res.status}${detail ? `：${detail}` : ""}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  const calls = new Map();
  const handleData = (data) => {
    if (data === "[DONE]") return;
    let json;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }
    const delta = json.choices?.[0]?.delta;
    if (!delta) return;
    if (delta.content) {
      content += delta.content;
      onDelta(delta.content);
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const part of delta.tool_calls) {
        const index = part.index ?? 0;
        let entry = calls.get(index);
        if (!entry) {
          entry = { id: "", name: "", arguments: "" };
          calls.set(index, entry);
        }
        if (part.id) entry.id = part.id;
        if (part.function?.name) entry.name += part.function.name;
        if (part.function?.arguments) entry.arguments += part.function.arguments;
      }
    }
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line.startsWith("data:")) continue;
      handleData(line.slice(5).trim());
    }
  }
  return { content, toolCalls: [...calls.values()].filter((c) => c.name) };
}

async function streamWithMcpTools(channel, messages, onDelta, onTool) {
  const clients = [];
  const toolMap = new Map();
  const tools = [];
  try {
    const servers = (config.mcpServers || []).filter((s) => s.enabled !== false).slice(0, 5);
    for (const server of servers) {
      let client;
      try {
        client = createMcpClient(server);
        await client.ready;
        clients.push(client);
        const listed = await client.listTools();
        for (const tool of listed) {
          if (tools.length >= 40) break;
          const safe = String(server.name || "mcp").replace(/[^a-zA-Z0-9_-]/g, "_");
          const exposed = `${safe}__${tool.name}`.slice(0, 64);
          toolMap.set(exposed, { client, tool: tool.name });
          tools.push({
            type: "function",
            function: {
              name: exposed,
              description: tool.description || "",
              parameters: tool.inputSchema || { type: "object", properties: {} },
            },
          });
        }
      } catch {
        if (client) client.close();
      }
    }
    const working = [...messages];
    for (let round = 0; round < 4; round += 1) {
      const { content, toolCalls } = await runUpstreamTurn(channel, working, tools, onDelta);
      if (!toolCalls.length) return content;
      working.push({
        role: "assistant",
        content: content || null,
        tool_calls: toolCalls.map((tc) => ({
          id: tc.id || `call_${round}_${tc.name}`,
          type: "function",
          function: { name: tc.name, arguments: tc.arguments || "{}" },
        })),
      });
      for (const tc of toolCalls) {
        const target = toolMap.get(tc.name);
        onTool?.({ name: tc.name, status: "running" });
        let resultText;
        if (!target) {
          resultText = `未知工具：${tc.name}`;
        } else {
          try {
            let parsed = {};
            try {
              parsed = JSON.parse(tc.arguments || "{}");
            } catch {
              parsed = {};
            }
            resultText = extractToolText(await target.client.callTool(target.tool, parsed));
          } catch (error) {
            resultText = `工具调用失败：${error.message}`;
          }
        }
        onTool?.({ name: tc.name, status: "done", preview: resultText.slice(0, 120) });
        working.push({ role: "tool", tool_call_id: tc.id || `call_${round}_${tc.name}`, content: resultText });
      }
    }
    return "";
  } finally {
    for (const client of clients) client.close();
  }
}

async function handleApi(req, res, url) {
  const { pathname } = url;
  const isReplay = pathname === "/api/replay" || pathname.startsWith("/api/replay/");
  const isPair = pathname === "/api/pair" || pathname === "/api/pair/qr.svg";
  if (!isReplay && !isPair && !authorized(req, url)) return sendJson(res, 401, { error: "需要配对 token" });

  if (isPair) {
    const remote = req.socket.remoteAddress || "";
    const loopback = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
    if (!loopback) return sendJson(res, 403, { error: "配对二维码仅本机可访问" });
    const addrs = Object.values(os.networkInterfaces())
      .flat()
      .filter((i) => i && i.family === "IPv4" && !i.internal)
      .map((i) => i.address);
    if (pathname === "/api/pair") {
      return sendJson(res, 200, {
        ok: true,
        lan: LAN,
        tokenRequired: Boolean(TOKEN),
        urls: addrs.map((a) => `http://${a}:${PORT}`),
        usbUrl: `http://127.0.0.1:${PORT}`,
      });
    }
    const usbMode = url.searchParams.get("usb") === "1";
    if (!usbMode && !LAN) return sendJson(res, 400, { error: "请使用 npm run lan 启动网关" });
    if (!usbMode && !addrs.length) return sendJson(res, 400, { error: "没有可用的局域网地址" });
    const idx = Math.max(0, Math.min(Math.max(0, addrs.length - 1), Number(url.searchParams.get("i") || 0) || 0));
    const targetUrl = usbMode ? `http://127.0.0.1:${PORT}` : `http://${addrs[idx]}:${PORT}`;
    const payload = `particle-pocket://pair?url=${encodeURIComponent(targetUrl)}&token=${encodeURIComponent(TOKEN)}`;
    res.writeHead(200, { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "no-store" });
    res.end(qrSvg(payload));
    return;
  }

  if (req.method === "POST" && pathname === "/api/replay") {
    const body = await readBody(req);
    const iv = String(body.iv || "");
    const ciphertext = String(body.ciphertext || "");
    if (!iv || !ciphertext || ciphertext.length > 400000) {
      return sendJson(res, 400, { error: "回放内容不合法" });
    }
    const id = crypto.randomBytes(6).toString("hex");
    replays[id] = { iv, ciphertext, createdAt: new Date().toISOString() };
    const ids = Object.keys(replays).sort((a, b) => (replays[a].createdAt < replays[b].createdAt ? 1 : -1));
    for (const old of ids.slice(80)) delete replays[old];
    await writeJson(REPLAYS_FILE, replays);
    return sendJson(res, 200, { id, path: `/replay.html#${id}.<key>` });
  }

  if (req.method === "GET" && pathname.startsWith("/api/replay/")) {
    const id = pathname.slice("/api/replay/".length);
    const item = replays[id];
    if (!item) return sendJson(res, 404, { error: "回放不存在或已过期" });
    return sendJson(res, 200, { id, iv: item.iv, ciphertext: item.ciphertext, createdAt: item.createdAt });
  }

  if (req.method === "GET" && pathname === "/api/health") {
    return sendJson(res, 200, {
      ok: true,
      name: "particle-pocket",
      version: "0.23.0",
      mode: config.mode,
      tokenRequired: Boolean(TOKEN),
      host: HOST,
      port: PORT,
    });
  }

  if (req.method === "GET" && pathname === "/api/config") {
    return sendJson(res, 200, publicConfig());
  }

  if (req.method === "PUT" && pathname === "/api/config") {
    const body = await readBody(req);
    const next = { ...config };
    if (body.mode === "openai" || body.mode === "demo") next.mode = body.mode;
    if (typeof body.baseUrl === "string") next.baseUrl = body.baseUrl.trim();
    if (typeof body.model === "string") next.model = body.model.trim();
    if (typeof body.system === "string") next.system = body.system;
    if (typeof body.apiKey === "string" && body.apiKey.trim()) next.apiKey = body.apiKey.trim();
    if (body.clearKey === true) next.apiKey = "";
    config = next;
    await writeJson(CONFIG_FILE, config);
    return sendJson(res, 200, publicConfig());
  }

  if (req.method === "POST" && pathname === "/api/chat") {
    const body = await readBody(req);
    return handleChat(req, res, body);
  }

  if (req.method === "GET" && pathname === "/api/tasks") {
    return sendJson(res, 200, { tasks: tasks.map(({ running, ...rest }) => rest) });
  }

  if (req.method === "POST" && pathname === "/api/tasks") {
    const body = await readBody(req);
    const name = String(body.name || "").trim().slice(0, 60) || "未命名任务";
    const when = String(body.when || "").trim();
    const action = String(body.action || "").trim();
    const value = String(body.value || "").trim().slice(0, 500);
    if (!taskWhenValid(when)) return sendJson(res, 400, { error: "计划格式应为 daily@HH:MM 或 every@Nm" });
    if (!TASK_ACTIONS.has(action)) return sendJson(res, 400, { error: "不支持的动作" });
    if (tasks.length >= 50) return sendJson(res, 429, { error: "定时任务已达上限" });
    const task = {
      id: crypto.randomUUID(),
      name,
      when,
      action,
      value,
      enabled: true,
      createdAt: new Date().toISOString(),
      lastRun: when.startsWith("every@") ? new Date().toISOString() : null,
      lastStatus: "",
    };
    tasks.push(task);
    await writeJson(TASKS_FILE, tasks);
    return sendJson(res, 200, { task });
  }

  if (req.method === "POST" && pathname.startsWith("/api/tasks/") && pathname.endsWith("/run")) {
    const id = pathname.slice("/api/tasks/".length, -"/run".length);
    const task = tasks.find((t) => t.id === id);
    if (!task) return sendJson(res, 404, { error: "任务不存在" });
    if (task.running) return sendJson(res, 409, { error: "任务正在执行" });
    runTask(task);
    return sendJson(res, 200, { ok: true, task });
  }

  if (req.method === "DELETE" && pathname.startsWith("/api/tasks/")) {
    const id = pathname.slice("/api/tasks/".length);
    const index = tasks.findIndex((t) => t.id === id);
    if (index < 0) return sendJson(res, 404, { error: "任务不存在" });
    tasks.splice(index, 1);
    await writeJson(TASKS_FILE, tasks);
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === "GET" && pathname === "/api/phone/status") {
    return sendJson(res, 200, {
      ok: true,
      online: Date.now() - phoneRelay.lastSeen < 5000,
      lastSeen: phoneRelay.lastSeen,
      accessibility: Boolean(phoneRelay.info.accessibility),
      pending: phoneRelay.queue.length,
      lastResult: phoneRelay.lastResult,
    });
  }

  if (req.method === "POST" && pathname === "/api/phone/poll") {
    const body = await readBody(req);
    phoneRelay.lastSeen = Date.now();
    phoneRelay.info = { accessibility: Boolean(body.accessibility), platform: String(body.platform || "android") };
    const command = phoneRelay.queue.shift() || null;
    return sendJson(res, 200, { ok: true, command });
  }

  if (req.method === "POST" && pathname === "/api/phone/result") {
    const body = await readBody(req);
    const id = String(body.id || "");
    const result = { ok: Boolean(body.ok), result: body.result ?? null };
    phoneRelay.lastResult = { ...result, at: new Date().toISOString() };
    const waiter = phoneRelay.waiters.get(id);
    if (waiter) {
      clearTimeout(waiter.timer);
      phoneRelay.waiters.delete(id);
      waiter.resolve(result);
    }
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === "POST" && pathname === "/api/phone/command") {
    const body = await readBody(req);
    const allowed = new Set([
      "read_screen", "tap_text", "tap", "input", "back", "home", "recents", "swipe", "open_app", "open_settings",
      "scan_storage", "storage_overview", "delete_files", "open_files_access",
      "clipboard_get", "clipboard_set", "ocr_screen",
    ]);
    const action = String(body.action || "");
    if (!allowed.has(action)) return sendJson(res, 400, { error: `未知手机动作：${action}` });
    if (phoneRelay.queue.length >= 20) return sendJson(res, 429, { error: "手机任务队列已满" });
    const id = crypto.randomUUID();
    const command = { id, action };
    for (const key of ["text", "name", "page"]) if (body[key] !== undefined) command[key] = String(body[key]).slice(0, 500);
    if (Array.isArray(body.paths)) command.paths = body.paths.slice(0, 200).map((p) => String(p).slice(0, 1000));
    for (const key of ["x", "y", "x1", "y1", "x2", "y2"]) if (body[key] !== undefined) command[key] = Number(body[key]);
    phoneRelay.queue.push(command);
    const timeoutMs = Math.max(3000, Math.min(60000, Number(body.timeoutMs) || 20000));
    const outcome = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        phoneRelay.waiters.delete(id);
        const index = phoneRelay.queue.indexOf(command);
        if (index >= 0) phoneRelay.queue.splice(index, 1);
        resolve({ ok: false, result: "手机在超时时间内没有响应（请确认 App 在前台并已开启无障碍）", timeout: true });
      }, timeoutMs);
      phoneRelay.waiters.set(id, { resolve, timer });
    });
    if (outcome.timeout) return sendJson(res, 408, { error: outcome.result });
    return sendJson(res, 200, outcome);
  }

  if (req.method === "POST" && pathname === "/api/phone/step") {
    const body = await readBody(req);
    const goal = String(body.goal || "").trim().slice(0, 600);
    const screen = String(body.screen || "").slice(0, 6000);
    if (!goal) return sendJson(res, 400, { error: "缺少目标" });
    const channel = { ...config, ...(body.channel || {}) };
    if (body.channel && !body.channel.apiKey && config.apiKey) channel.apiKey = config.apiKey;
    const system = `你是一台 Android 手机的自动化操作员。根据用户目标和当前屏幕信息，每一步只输出一个 JSON 对象，不要输出 Markdown 或解释。可用动作：
{"action":"tap_text","text":"要点击的可见文字"}
{"action":"tap","x":123,"y":456}
{"action":"input","text":"要输入的文字"}
{"action":"back"}
{"action":"home"}
{"action":"recents"}
{"action":"swipe","x1":500,"y1":1500,"x2":500,"y2":500}
{"action":"open_app","name":"应用名称"}
{"action":"done","summary":"完成情况"}
坐标基于手机屏幕像素；优先使用 tap_text。一次只做一个动作，等下一步屏幕信息再继续。目标已完成时返回 done。`;
    openSse(res);
    try {
      await streamReply(channel, [{ role: "user", content: `目标：${goal}\n\n当前屏幕：\n${screen}\n\n请输出下一步动作。` }], (delta) => sseWrite(res, { delta }), system);
      sseWrite(res, { done: true });
    } catch (error) {
      sseWrite(res, { error: error?.message || String(error) });
    }
    res.end();
    return;
  }

  if (req.method === "GET" && pathname === "/api/session") {
    return sendJson(res, 200, session);
  }

  if (req.method === "DELETE" && pathname === "/api/session") {
    session = { messages: [], updatedAt: new Date().toISOString() };
    await writeJson(SESSION_FILE, session);
    broadcast({ type: "clear" });
    return sendJson(res, 200, session);
  }

  if (req.method === "POST" && pathname === "/api/session/messages") {
    const body = await readBody(req);
    const role = body.role === "assistant" ? "assistant" : "user";
    const content = String(body.content || "").trim();
    if (!content) return sendJson(res, 400, { error: "消息不能为空" });
    const entry = await appendSession({ role, content });
    return sendJson(res, 200, { message: entry });
  }

  if (req.method === "POST" && pathname === "/api/session/chat") {
    const body = await readBody(req);
    return handleSessionChat(req, res, body);
  }

  if (req.method === "GET" && pathname === "/api/hive/agents") {
    return sendJson(res, 200, { agents: publicAgents() });
  }

  if (req.method === "POST" && pathname === "/api/hive/run") {
    const body = await readBody(req);
    return handleHive(req, res, body);
  }

  if (req.method === "GET" && pathname === "/api/mcp") {
    return sendJson(res, 200, { servers: config.mcpServers || [] });
  }

  if (req.method === "PUT" && pathname === "/api/mcp") {
    const body = await readBody(req);
    const list = Array.isArray(body.servers) ? body.servers.slice(0, 30).map(sanitizeServer) : [];
    config.mcpServers = list;
    await writeJson(CONFIG_FILE, config);
    return sendJson(res, 200, { servers: config.mcpServers });
  }

  if (req.method === "POST" && pathname === "/api/mcp/test") {
    const body = await readBody(req);
    const result = await testMcpServer(body.server || {});
    return sendJson(res, 200, result);
  }

  if (req.method === "GET" && pathname === "/api/session/events") {
    openSse(res);
    res.write(`data: ${JSON.stringify({ type: "hello" })}\n\n`);
    return;
  }

  return sendJson(res, 404, { error: "未知的接口" });
}

async function serveStatic(res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === "/") rel = "/index.html";
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end("forbidden");
    return;
  }
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) throw new Error("not a file");
    res.writeHead(200, {
      "content-type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "cache-control": "no-cache",
      "service-worker-allowed": "/",
    });
    fs.createReadStream(filePath).pipe(res);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("404 Not Found");
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
    } else {
      await serveStatic(res, url.pathname);
    }
  } catch (error) {
    console.error(error);
    if (!res.headersSent) sendJson(res, 500, { error: error?.message || String(error) });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  const local = `http://127.0.0.1:${PORT}`;
  console.log("");
  console.log("  Particle-1 Pocket · 网关已启动");
  console.log(`  本机访问： ${local}`);
  if (LAN) {
    const addrs = Object.values(os.networkInterfaces())
      .flat()
      .filter((i) => i && i.family === "IPv4" && !i.internal)
      .map((i) => i.address);
    for (const addr of addrs) console.log(`  局域网：   http://${addr}:${PORT}`);
    console.log(`  配对 token： ${TOKEN}`);
    console.log(`  手机扫码： 本机打开上面的「本机访问」→「电脑」页 →「显示配对二维码」`);
  } else {
    console.log("  手机配对：加 --lan 参数后，用局域网地址 + token 连接");
  }
  console.log(`  模式：     ${config.mode}${config.mode === "openai" ? ` (${config.model} @ ${config.baseUrl})` : ""}`);
  console.log("");
});
