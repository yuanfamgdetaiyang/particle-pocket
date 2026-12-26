import { LANGS, DICT, EXTRA } from "./i18n.js";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const DEFAULTS = {
  mode: "demo",
  baseUrl: "https://api.deepseek.com/v1",
  model: "deepseek-chat",
  apiKey: "",
  system: "",
  accent: "violet",
  theme: "dark",
  gateway: "",
  token: "",
  plugins: [],
  simple: false,
  characterId: "",
  lang: "zh",
  tts: false,
  presets: [],
};

const DEFAULT_PRESETS = [
  { id: "default-who", labelKey: "你是谁", text: "你是谁？介绍一下你自己" },
  { id: "default-code", labelKey: "写段代码", text: "帮我写一段示例代码" },
  { id: "default-what", labelKey: "能做什么", text: "今天可以让你帮我做什么？" },
];

function t(key, ...args) {
  const dict = { ...(DICT[settings.lang] || {}), ...(EXTRA[settings.lang] || {}) };
  let s = dict[key] ?? key;
  args.forEach((arg, i) => {
    s = s.replaceAll(`{${i}}`, arg);
  });
  return s;
}

function applyI18n() {
  document.documentElement.lang = settings.lang === "zh" ? "zh-CN" : settings.lang;
  $$("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  $$("[data-i18n-html]").forEach((el) => {
    el.innerHTML = t(el.dataset.i18nHtml);
  });
  $$("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
  $$("[data-i18n-title]").forEach((el) => {
    el.title = t(el.dataset.i18nTitle);
  });
  $$("[data-i18n-aria]").forEach((el) => {
    el.setAttribute("aria-label", t(el.dataset.i18nAria));
  });
}

function renderLangGrid() {
  const grid = $("#langGrid");
  if (!grid) return;
  grid.innerHTML = LANGS.map(
    (l) => `<button type="button" class="lang-chip ${settings.lang === l.id ? "active" : ""}" data-lang="${l.id}">${l.name}</button>`
  ).join("");
  grid.querySelectorAll("[data-lang]").forEach((b) =>
    b.addEventListener("click", () => {
      settings.lang = b.dataset.lang;
      saveSettings();
      applyI18n();
      renderLangGrid();
      refreshDynamicUI();
    })
  );
}

const DEFAULT_SYSTEM =
  "你是 Particle-1，由 Particle AI 创造的编程助手。你直接、可靠、简洁，先给结论，再给关键原因，不编造自己没有验证过的事。";

const PLUGINS = [
  { id: "review", icon: "🔍", name: "代码审查", desc: "按严重级别挑毛病，附具体修改建议", prompt: "回答时切换为严格的代码审查模式：按严重级别（高/中/低）列出问题，每条给出具体修改建议。" },
  { id: "weekly", icon: "🗓️", name: "周报助手", desc: "把零散进展整理成结构化周报", prompt: "回答时把用户给的零散内容整理成结构化周报：本周进展 / 下周计划 / 风险与需要的支持。" },
  { id: "translator", icon: "🌐", name: "翻译官", desc: "中英互译，保留语气与专有名词", prompt: "回答时作为翻译官：中文和英文互译，保留原文语气和专有名词，只输出译文。" },
  { id: "feynman", icon: "🎓", name: "费曼老师", desc: "用最白话的类比把概念讲明白", prompt: "回答时用费曼学习法：先用一个生活类比讲清楚，再给不超过五句话的要点。" },
  { id: "planner", icon: "🧩", name: "任务拆解", desc: "把大任务拆成可执行的小步骤", prompt: "回答时先把任务拆成 3-6 个可执行步骤，并标出第一步的最小行动。" },
];

const STORE_KEY = "p1.settings";
const CHAT_KEY = "p1.chat";
const SESSIONS_KEY = "p1.sessions";

let settings = loadSettings();
let sessionsStore = loadSessionsStore();
let chat = activeSessionMessages();

function newId() {
  return (crypto.randomUUID && crypto.randomUUID()) || `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function loadSessionsStore() {
  try {
    const data = JSON.parse(localStorage.getItem(SESSIONS_KEY) || "null");
    if (data && Array.isArray(data.list) && data.list.length) {
      for (const s of data.list) {
        if (!Array.isArray(s.messages)) s.messages = [];
        if (typeof s.draft !== "string") s.draft = "";
      }
      return data;
    }
  } catch {
    // 回退到旧版单会话数据
  }
  let legacy = [];
  try {
    legacy = JSON.parse(localStorage.getItem(CHAT_KEY) || "[]");
  } catch {
    legacy = [];
  }
  const first = {
    id: newId(),
    title: "新对话",
    messages: Array.isArray(legacy) ? legacy.slice(-80) : [],
    draft: "",
    updatedAt: new Date().toISOString(),
  };
  const store = { activeId: first.id, list: [first] };
  localStorage.setItem(SESSIONS_KEY, JSON.stringify(store));
  return store;
}

function activeSessionRecord() {
  let s = sessionsStore.list.find((x) => x.id === sessionsStore.activeId);
  if (!s) {
    s = sessionsStore.list[0];
    sessionsStore.activeId = s.id;
  }
  return s;
}

function activeSessionMessages() {
  return activeSessionRecord().messages;
}
let remote = [];
let remoteIds = new Map();
let remoteTemp = null;
let remoteSource = null;
let remoteStatus = "offline";
let busyChat = false;
let busyRemote = false;
let currentChatAbort = null;
let chatQueue = [];
let flushNext = null;
let pendingImages = [];
let stickToBottom = true;
let editingPresetId = null;

let hiveMode = "split";
let hiveRunning = false;
let hiveAbort = null;
let hiveEntries = [];
let lastHiveTask = "";
const HIVE_KEY = "p1.hive";

function saveHiveState() {
  try {
    localStorage.setItem(
      HIVE_KEY,
      JSON.stringify({
        task: lastHiveTask,
        entries: hiveEntries.map((e) => ({ agent: e.agent, content: e.content })),
      })
    );
  } catch {
    // 存储写满时忽略
  }
}

function loadHiveState() {
  try {
    const data = JSON.parse(localStorage.getItem(HIVE_KEY) || "null");
    if (data && Array.isArray(data.entries) && data.entries.length) {
      lastHiveTask = String(data.task || "");
      hiveEntries = data.entries.map((e) => ({
        agent: e.agent,
        status: e.content ? "done" : "waiting",
        content: String(e.content || ""),
      }));
      renderHiveBoard();
      const states = {};
      for (const e of hiveEntries) states[e.agent] = e.status === "done" ? "done" : "idle";
      setHexStates(states);
    }
  } catch {
    // 忽略损坏的缓存
  }
}
const AGENT_META = {
  lead: { name: "Particle-1", role: "主控" },
  coder: { name: "Particle-Code", role: "编码" },
  scout: { name: "Particle-Scout", role: "侦察" },
};

const COMPANION_KEY = "p1.companion";
let companion = loadCompanion();
let companionBusy = false;
let companionTimer = null;
const PAT_LINES = [
  "嘿嘿，再摸一下。",
  "被摸头了，能量 +1。",
  "我记着呢，今天你来找过我。",
  "今天也一起把难事拆小一点吧。",
  "呼噜呼噜……啊，我没睡着。",
];

function loadCompanion() {
  try {
    const data = JSON.parse(localStorage.getItem(COMPANION_KEY) || "{}");
    return {
      chats: Array.isArray(data.chats) ? data.chats : [],
      pats: Number(data.pats) || 0,
      treats: Number(data.treats) || 0,
      naps: Number(data.naps) || 0,
      lastTalk: data.lastTalk || null,
    };
  } catch {
    return { chats: [], pats: 0, treats: 0, naps: 0, lastTalk: null };
  }
}
function saveCompanion() {
  localStorage.setItem(
    COMPANION_KEY,
    JSON.stringify({ ...companion, chats: companion.chats.slice(-12) })
  );
}

function loadSettings() {
  try {
    const merged = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE_KEY) || "{}") };
    if (!Array.isArray(merged.plugins)) merged.plugins = [];
    if (!Array.isArray(merged.presets)) merged.presets = [];
    return merged;
  } catch {
    return { ...DEFAULTS };
  }
}
function saveSettings() {
  localStorage.setItem(STORE_KEY, JSON.stringify(settings));
}
function saveChat() {
  const s = activeSessionRecord();
  s.messages = chat.slice(-80);
  s.updatedAt = new Date().toISOString();
  const firstUser = s.messages.find((m) => m.role === "user");
  if (firstUser && (!s.title || s.title === "新对话" || s.title === t("新对话"))) {
    s.title = firstUser.content.replace(/\s+/g, " ").trim().slice(0, 18) || t("新对话");
  }
  sessionsStore.activeId = s.id;
  try {
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessionsStore));
  } catch {
    for (const m of s.messages) {
      if (Array.isArray(m.images) && m.images.length) m.images = [];
    }
    try {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessionsStore));
    } catch {
      // 存储不可用时静默降级
    }
  }
}

const CHARACTERS_KEY = "p1.characters";
let characters = loadCharacters();

function loadCharacters() {
  try {
    const list = JSON.parse(localStorage.getItem(CHARACTERS_KEY) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function saveCharacters() {
  localStorage.setItem(CHARACTERS_KEY, JSON.stringify(characters));
}
function activeCharacter() {
  return characters.find((c) => c.id === settings.characterId) || null;
}
function characterSystem() {
  const c = activeCharacter();
  if (!c) return null;
  const parts = [`你是「${c.name}」。${c.description || ""}`.trim()];
  if (c.personality) parts.push(`性格：${c.personality}`);
  if (c.scenario) parts.push(`场景：${c.scenario}`);
  if (c.mesExample) parts.push(`对话风格示例：\n${c.mesExample}`);
  return parts.join("\n");
}

function effectiveSystem() {
  const base = characterSystem() || settings.system || DEFAULT_SYSTEM;
  const extras = PLUGINS.filter((p) => settings.plugins.includes(p.id)).map((p) => p.prompt);
  return [base, ...extras].join("\n\n");
}

function resolvedTheme() {
  if (settings.theme === "system") {
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  return settings.theme === "light" ? "light" : "dark";
}

function applyTheme() {
  const theme = resolvedTheme();
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.accent = settings.accent;
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#f4f5fb" : "#0b0d14");
}

const toastTimer = { id: null };
function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toastTimer.id);
  toastTimer.id = setTimeout(() => el.classList.remove("show"), 1800);
}

const uid = () =>
  (crypto.randomUUID && crypto.randomUUID()) || `m-${Date.now()}-${Math.random().toString(16).slice(2)}`;

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderMarkdown(text) {
  const parts = String(text ?? "").split("```");
  let html = "";
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      const nl = part.indexOf("\n");
      const code = nl >= 0 ? part.slice(nl + 1) : part;
      html += `<pre><code>${escapeHtml(code.replace(/\n$/, ""))}</code></pre>`;
      return;
    }
    let s = escapeHtml(part);
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    s = s.replace(/^[-•] (.+)$/gm, "· $1");
    s = s.replace(/\n/g, "<br>");
    html += s;
  });
  return html;
}

function timeLabel(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

/* ───────────── 对话视图 ───────────── */

function welcomeHtml() {
  return `
  <div class="hero">
    <div class="orb" aria-hidden="true">
      <svg viewBox="0 0 64 64"><defs><linearGradient id="hm2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs><ellipse cx="32" cy="32" rx="25" ry="10" fill="none" stroke="url(#hm2)" stroke-width="2.4" transform="rotate(-24 32 32)"/><ellipse cx="32" cy="32" rx="22" ry="8" fill="none" stroke="url(#hm2)" stroke-width="1.6" opacity="0.5" transform="rotate(38 32 32)"/><circle cx="32" cy="32" r="9" fill="url(#hm2)"/><circle cx="32" cy="32" r="3.4" fill="#fff" opacity="0.9"/><circle cx="51" cy="23" r="2.6" fill="#f5d0fe"/><circle cx="12" cy="41" r="2" fill="#67e8f9"/></svg>
    </div>
    <h1>${escapeHtml(t("把 Particle-1 装进口袋"))}</h1>
    <p>${escapeHtml(t("手机本机对话，或者连着电脑上的同一个会话继续干。"))}</p>
    <div class="cards">
      <article>
        <span class="ico"><svg viewBox="0 0 24 24"><path d="M5 4h14v13H8l-3 3V4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg></span>
        <h3>${escapeHtml(t("本机对话"))}</h3>
        <p>${escapeHtml(t("流式回复、代码块、会话记录都存在这台设备上。"))}</p>
      </article>
      <article>
        <span class="ico"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 20h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></span>
        <h3>${escapeHtml(t("遥控电脑"))}</h3>
        <p>${escapeHtml(t("电脑跑一个网关，手机随时加入同一个 Particle-1 会话。"))}</p>
      </article>
      <article>
        <span class="ico"><svg viewBox="0 0 24 24"><path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z" fill="currentColor"/></svg></span>
        <h3>${escapeHtml(t("自带频道"))}</h3>
        <p>${escapeHtml(t("演示模式开箱即用，也能接任意 OpenAI 兼容接口。"))}</p>
      </article>
    </div>
  </div>`;
}

function renderChat() {
  const box = $("#chatMessages");
  if (!chat.length) {
    box.innerHTML = welcomeHtml();
    return;
  }
  box.innerHTML = "";
  for (const m of chat) box.appendChild(messageNode(m));
  stickToBottom = true;
  scrollChat();
  $("#jumpBottom")?.classList.add("hidden");
}

function messageNode(m) {
  const row = document.createElement("div");
  row.className = `msg-row ${m.role}`;
  row.dataset.id = m.id || "";
  const avatar = document.createElement("div");
  avatar.className = "avatar";
  if (m.role === "user") {
    avatar.textContent = t("你");
  } else {
    avatar.innerHTML =
      '<svg viewBox="0 0 32 32" width="20" height="20" aria-hidden="true"><ellipse cx="16" cy="16" rx="13" ry="5.5" fill="none" stroke="currentColor" stroke-width="1.4" opacity="0.6" transform="rotate(-24 16 16)"/><circle cx="16" cy="16" r="6.5" fill="currentColor"/><circle cx="13.6" cy="14.8" r="1.1" fill="#0c1020"/><circle cx="18.4" cy="14.8" r="1.1" fill="#0c1020"/></svg>';
    avatar.classList.add("assistant-avatar");
  }
  const wrap = document.createElement("div");
  wrap.className = "msg-wrap";
  const bubble = document.createElement("div");
  bubble.className = "bubble" + (m.streaming ? " streaming" : "");
  const imgsHtml =
    Array.isArray(m.images) && m.images.length
      ? `<div class="bubble-imgs">${m.images.map((src) => `<img class="bubble-img" src="${escapeHtml(src)}" alt="">`).join("")}</div>`
      : "";
  bubble.innerHTML = imgsHtml + renderMarkdown(m.content);
  wrap.appendChild(bubble);
  if (m.at) {
    const t = document.createElement("div");
    t.className = "msg-time";
    t.textContent = timeLabel(m.at);
    wrap.appendChild(t);
  }
  if (!m.streaming) {
    const actions = document.createElement("div");
    actions.className = "msg-actions";
    actions.innerHTML =
      `<button type="button" data-act="copy">${escapeHtml(t("复制"))}</button>` +
      (m.role === "assistant"
        ? `<button type="button" data-act="regen">${escapeHtml(t("重新生成"))}</button>`
        : `<button type="button" data-act="edit">${escapeHtml(t("编辑"))}</button>`);
    actions.querySelector('[data-act="copy"]').addEventListener("click", async () => {
      await copyText(m.content);
      toast(t("已复制"));
    });
    const regen = actions.querySelector('[data-act="regen"]');
    if (regen) regen.addEventListener("click", () => regenerateFrom(m.id));
    const edit = actions.querySelector('[data-act="edit"]');
    if (edit) edit.addEventListener("click", () => editUserMessage(m.id));
    wrap.appendChild(actions);
  }
  row.append(avatar, wrap);
  return row;
}

function editUserMessage(messageId) {
  if (busyChat) return;
  const idx = chat.findIndex((m) => m.id === messageId);
  if (idx < 0) return;
  const text = chat[idx].content;
  const restoredImages = Array.isArray(chat[idx].images) ? chat[idx].images.map((url) => ({ id: uid(), dataUrl: url })) : [];
  chat.splice(idx);
  saveChat();
  renderChat();
  if (restoredImages.length) {
    pendingImages = restoredImages;
    renderAttachPreview();
  }
  const input = $("#chatInput");
  input.value = text;
  autoGrow(input);
  input.focus();
  switchTab("chat");
}

function regenerateFrom(assistantId) {
  if (busyChat) return;
  const idx = chat.findIndex((m) => m.id === assistantId);
  if (idx < 0) return;
  const prevUser = [...chat.slice(0, idx)].reverse().find((m) => m.role === "user");
  if (!prevUser) return;
  const userIdx = chat.findIndex((m) => m.id === prevUser.id);
  const text = prevUser.content;
  chat.splice(userIdx);
  saveChat();
  renderChat();
  sendChat(text);
}

function bubbleFor(id) {
  const row = [...$("#chatMessages").querySelectorAll(".msg-row")].find((r) => r.dataset.id === id);
  return row ? row.querySelector(".bubble") : null;
}

function scrollChat() {
  const box = $("#chatMessages");
  if (stickToBottom) box.scrollTop = box.scrollHeight;
}

function autoGrow(el) {
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 140) + "px";
}

async function* readSse(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n\n")) >= 0) {
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      const line = chunk.split("\n").find((l) => l.startsWith("data:"));
      if (!line) continue;
      try {
        yield JSON.parse(line.slice(5).trim());
      } catch {
        // 忽略非 JSON 帧
      }
    }
  }
}

async function* localDemo(text) {
  const reply = `收到：「${text.slice(0, 100)}」\n\n现在我连不上本机网关，所以这是浏览器里的离线演示回复。运行 \`npm start\` 后刷新页面，就能用完整的流式会话和电脑联动。`;
  for (let i = 0; i < reply.length; i += 4) {
    yield reply.slice(i, i + 4);
    await new Promise((r) => setTimeout(r, 20));
  }
}

function renderQueue() {
  const bar = $("#queueBar");
  if (!chatQueue.length) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }
  bar.classList.remove("hidden");
  bar.innerHTML =
    `<span>${escapeHtml(t("排队中："))}</span>` +
    chatQueue
      .map(
        (item, i) =>
          `<span class="queue-chip"><span>${escapeHtml(item)}</span><button type="button" data-queue-remove="${i}" aria-label="×">×</button></span>`
      )
      .join("") +
    `<button class="btn small-btn" id="queueFlush" type="button">${escapeHtml(t("立即插话"))}</button>`;
  bar.querySelectorAll("[data-queue-remove]").forEach((b) => {
    b.addEventListener("click", () => {
      chatQueue.splice(Number(b.dataset.queueRemove), 1);
      renderQueue();
    });
  });
  const flush = bar.querySelector("#queueFlush");
  if (flush) {
    flush.addEventListener("click", () => {
      if (!chatQueue.length) return;
      flushNext = chatQueue.shift();
      renderQueue();
      if (currentChatAbort) currentChatAbort.abort();
    });
  }
}

function useVoiceInput() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = $("#micBtn");
  const input = $("#chatInput");
  if (!SR) {
    btn.addEventListener("click", () => toast(t("这个浏览器不支持语音输入")));
    return;
  }
  let recog = null;
  let listening = false;
  let baseText = "";
  btn.addEventListener("click", () => {
    if (listening) {
      recog?.stop();
      return;
    }
    recog = new SR();
    recog.lang = "zh-CN";
    recog.interimResults = true;
    recog.continuous = false;
    baseText = input.value ? input.value.trimEnd() + " " : "";
    recog.onstart = () => {
      listening = true;
      btn.classList.add("recording");
    };
    recog.onresult = (e) => {
      let transcript = "";
      for (let i = 0; i < e.results.length; i++) transcript += e.results[i][0].transcript;
      input.value = baseText + transcript;
      autoGrow(input);
    };
    recog.onerror = (e) => {
      toast(e.error === "not-allowed" ? t("麦克风权限被拒绝了") : t("没听清，再试一次"));
    };
    recog.onend = () => {
      listening = false;
      btn.classList.remove("recording");
      input.focus();
    };
    try {
      recog.start();
    } catch {
      toast(t("语音输入启动失败"));
    }
  });
}

async function exportConversation() {
  if (!chat.length) {
    toast(t("还没有可导出的对话"));
    return;
  }
  const lines = ["# Particle-1 对话记录", "", `导出时间：${new Date().toLocaleString("zh-CN")}`, ""];
  for (const m of chat) {
    const imageNote = Array.isArray(m.images) && m.images.length ? `\n\n_[图片 ${m.images.length} 张]_` : "";
    lines.push(`## ${m.role === "user" ? "你" : "Particle-1"}`, "", (m.content || "") + imageNote, "");
  }
  const file = new File([lines.join("\n")], `particle-1-chat-${Date.now()}.md`, {
    type: "text/markdown",
  });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: "Particle-1 对话记录" });
      return;
    }
  } catch {
    // 用户取消分享或环境不支持，回退为下载
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(t("已导出 Markdown"));
}

function fileToScaledDataUrl(file, maxSide = 768) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read failed"));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        const scale = Math.min(1, maxSide / Math.max(width, height));
        width = Math.round(width * scale);
        height = Math.round(height * scale);
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      };
      img.onerror = () => reject(new Error("decode failed"));
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function renderAttachPreview() {
  const row = $("#attachPreview");
  if (!row) return;
  if (!pendingImages.length) {
    row.classList.add("hidden");
    row.innerHTML = "";
    return;
  }
  row.classList.remove("hidden");
  row.innerHTML = pendingImages
    .map(
      (p) =>
        `<div class="attach-thumb"><img src="${escapeHtml(p.dataUrl)}" alt=""><button type="button" data-attach-remove="${p.id}" aria-label="×">×</button></div>`
    )
    .join("");
  row.querySelectorAll("[data-attach-remove]").forEach((b) =>
    b.addEventListener("click", () => {
      pendingImages = pendingImages.filter((p) => p.id !== b.dataset.attachRemove);
      renderAttachPreview();
    })
  );
}

async function addAttachments(files) {
  for (const file of [...files].slice(0, 3)) {
    if (pendingImages.length >= 3) break;
    if (!file.type.startsWith("image/")) continue;
    try {
      const dataUrl = await fileToScaledDataUrl(file);
      pendingImages.push({ id: uid(), dataUrl });
    } catch {
      // 跳过无法读取的图片
    }
  }
  renderAttachPreview();
}

async function testChannel() {
  const out = $("#cfgTestResult");
  out.className = "test-result small";
  out.textContent = t("连接中…");
  const channel = {
    mode: settings.mode,
    baseUrl: $("#cfgBaseUrl").value.trim() || DEFAULTS.baseUrl,
    model: $("#cfgModel").value.trim() || DEFAULTS.model,
    apiKey: $("#cfgApiKey").value.trim() || settings.apiKey,
    system: settings.system || undefined,
  };
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "Reply with OK" }], channel }),
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    let text = "";
    for await (const ev of readSse(res)) {
      if (ev.delta) text += ev.delta;
      else if (ev.error) throw new Error(ev.error);
    }
    out.className = "test-result small ok";
    out.textContent = `${t("连接成功")}${text.trim() ? ` · ${text.trim().slice(0, 24)}` : ""}`;
  } catch (error) {
    out.className = "test-result small err";
    out.textContent = t("连接失败：{0}", error.message);
  }
}

function initOfflineBar() {
  const bar = $("#offlineBar");
  if (!bar) return;
  const update = () => bar.classList.toggle("hidden", navigator.onLine !== false);
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  update();
}

async function sendChat(text, fromQueue = false) {
  if (busyChat) {
    if (!fromQueue) {
      chatQueue.push(text);
      renderQueue();
      toast(t("当前还在回复，已加入队列"));
    }
    return;
  }
  busyChat = true;
  const input = $("#chatInput");
  const sendBtn = $("#chatSend");
  const stopBtn = $("#stopBtn");
  sendBtn.classList.add("hidden");
  stopBtn.classList.remove("hidden");

  const images = pendingImages.map((p) => p.dataUrl);
  pendingImages = [];
  renderAttachPreview();
  const userMessage = { id: uid(), role: "user", content: text, at: new Date().toISOString() };
  if (images.length) userMessage.images = images;
  chat.push(userMessage);
  const assistant = { id: uid(), role: "assistant", content: "", streaming: true, at: new Date().toISOString() };
  chat.push(assistant);
  saveChat();
  stickToBottom = true;
  renderChat();

  const history = chat
    .filter((m) => !m.streaming && (m.content || (Array.isArray(m.images) && m.images.length)))
    .slice(-30)
    .map(({ role, content, images }) => {
      if (role === "user" && Array.isArray(images) && images.length) {
        const parts = [];
        if (content) parts.push({ type: "text", text: content });
        for (const url of images) parts.push({ type: "image_url", image_url: { url } });
        if (!parts.length) parts.push({ type: "text", text: "请描述这些图片" });
        return { role, content: parts };
      }
      return { role, content };
    });

  const bubble = bubbleFor(assistant.id);
  const toolTraces = [];
  const toolHtml = () =>
    toolTraces.length
      ? `<div class="tool-trace">${toolTraces
          .map(
            (tool) =>
              `<span class="tool-chip ${tool.status}">🔧 ${escapeHtml(tool.name)}${tool.status === "done" ? " ✓" : " …"}</span>`
          )
          .join("")}</div>`
      : "";
  const paint = () => {
    if (bubble) bubble.innerHTML = renderMarkdown(assistant.content) + toolHtml();
    scrollChat();
  };

  const controller = new AbortController();
  currentChatAbort = controller;
  const sendSourceText = text || "（图片）";

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        messages: history,
        channel: {
          mode: settings.mode,
          baseUrl: settings.baseUrl,
          model: settings.model,
          apiKey: settings.apiKey,
          system: effectiveSystem(),
        },
      }),
    });
    if (!res.ok || !res.body) {
      const info = await res.json().catch(() => ({}));
      throw new Error(info.error || `HTTP ${res.status}`);
    }
    for await (const ev of readSse(res)) {
      if (ev.delta) {
        assistant.content += ev.delta;
        paint();
      } else if (ev.tool) {
        const existing = toolTraces.find((x) => x.name === ev.tool.name);
        if (existing) Object.assign(existing, ev.tool);
        else toolTraces.push({ ...ev.tool });
        paint();
      } else if (ev.error) {
        throw new Error(ev.error);
      }
    }
  } catch (error) {
    if (error?.name === "AbortError" || controller.signal.aborted) {
      assistant.content += assistant.content ? `\n\n${t("（已停止）")}` : t("（已停止）");
    } else if (!assistant.content && /fetch|network|Failed/i.test(error.message)) {
      for await (const delta of localDemo(sendSourceText)) {
        assistant.content += delta;
        paint();
      }
    } else if (!assistant.content) {
      assistant.content = t("出错了：{0}", error.message);
    } else {
      assistant.content += `\n\n${t("（中断：{0}）", error.message)}`;
    }
  } finally {
    currentChatAbort = null;
    assistant.streaming = false;
    saveChat();
    renderChat();
    if (!controller.signal.aborted && assistant.content) speakReply(assistant.content);
    busyChat = false;
    sendBtn.classList.remove("hidden");
    stopBtn.classList.add("hidden");
    if (flushNext) {
      const next = flushNext;
      flushNext = null;
      sendChat(next, true);
    } else if (chatQueue.length) {
      const next = chatQueue.shift();
      renderQueue();
      sendChat(next, true);
    } else {
      input.focus();
    }
  }
}

/* ───────────── 电脑共享会话 ───────────── */

function gatewayBase() {
  const raw = (settings.gateway || "").trim();
  if (!raw) return location.origin;
  return raw.replace(/\/+$/, "");
}

function gatewayHeaders() {
  const h = { "content-type": "application/json" };
  if (settings.token) h.authorization = `Bearer ${settings.token}`;
  return h;
}

function gatewayUrl(path) {
  const base = gatewayBase() + path;
  if (!settings.token) return base;
  return `${base}${base.includes("?") ? "&" : "?"}token=${encodeURIComponent(settings.token)}`;
}

function setRemoteStatus(status, text) {
  remoteStatus = status;
  const pill = $("#pcStatus");
  pill.className = `status-pill ${status}`;
  $("#pcStatusText").textContent = text;
}

function renderRemote() {
  const box = $("#remoteMessages");
  if (!remote.length) {
    box.innerHTML = `
      <div class="hero" style="padding-top:24px">
        <p style="max-width:34ch">${escapeHtml(t("电脑上的会话"))}<br><code>npm run lan</code> · <code>npm run pocket</code></p>
      </div>`;
    return;
  }
  box.innerHTML = "";
  for (const m of remote) box.appendChild(messageNode(m));
  if (remoteTemp) {
    const node = messageNode({ role: "assistant", content: remoteTemp.content, streaming: true });
    node.dataset.temp = "1";
    box.appendChild(node);
  }
  box.scrollTop = box.scrollHeight;
}

function syncRemoteMessage(message) {
  if (!message || remoteIds.has(message.id)) {
    renderRemote();
    return;
  }
  if (message.role === "assistant" && remoteTemp && message.content.startsWith(remoteTemp.content)) {
    remoteTemp = null;
  }
  remoteIds.set(message.id, message);
  remote.push(message);
  renderRemote();
}

async function connectRemote(silent = false) {
  if (remoteSource) {
    remoteSource.close();
    remoteSource = null;
  }
  setRemoteStatus("connecting", t("连接中…"));
  try {
    const res = await fetch(gatewayUrl("/api/session"), { headers: gatewayHeaders() });
    if (!res.ok) throw new Error(res.status === 401 ? t("token 不对") : `HTTP ${res.status}`);
    const data = await res.json();
    remoteIds = new Map();
    remote = [];
    for (const m of data.messages || []) {
      if (!remoteIds.has(m.id)) {
        remoteIds.set(m.id, m);
        remote.push(m);
      }
    }
    renderRemote();
    setRemoteStatus("online", t("已连接"));
    const source = new EventSource(gatewayUrl("/api/session/events"));
    remoteSource = source;
    source.onmessage = (ev) => {
      let event;
      try {
        event = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (event.type === "message") {
        if (remoteTemp && event.message.role === "assistant") remoteTemp = null;
        syncRemoteMessage(event.message);
      } else if (event.type === "clear") {
        remoteIds = new Map();
        remote = [];
        remoteTemp = null;
        renderRemote();
      }
    };
    source.onerror = () => {
      if (remoteStatus === "online") setRemoteStatus("connecting", t("重连中…"));
    };
    if (!silent) toast(t("已连接电脑网关"));
  } catch (error) {
    setRemoteStatus("offline", t("未连接"));
    if (!silent) toast(t("连接失败：{0}", error.message));
  }
}

async function sendRemote(text) {
  if (busyRemote) return;
  busyRemote = true;
  const sendBtn = $("#remoteForm .send");
  sendBtn.disabled = true;
  remoteTemp = { content: "" };
  renderRemote();
  try {
    const res = await fetch(gatewayUrl("/api/session/chat"), {
      method: "POST",
      headers: gatewayHeaders(),
      body: JSON.stringify({ text }),
    });
    if (!res.ok || !res.body) {
      const info = await res.json().catch(() => ({}));
      throw new Error(info.error || `HTTP ${res.status}`);
    }
    for await (const ev of readSse(res)) {
      if (ev.delta) {
        if (!remoteTemp) remoteTemp = { content: "" };
        remoteTemp.content += ev.delta;
        renderRemote();
      } else if (ev.error) {
        throw new Error(ev.error);
      } else if (ev.done && ev.message) {
        remoteTemp = null;
        syncRemoteMessage(ev.message);
      }
    }
  } catch (error) {
    remoteTemp = null;
    renderRemote();
    toast(t("发送失败：{0}", error.message));
  } finally {
    busyRemote = false;
    sendBtn.disabled = false;
  }
}

/* ───────────── 蜂巢 Agent Hive ───────────── */

function agState(state) {
  return state === "active" ? t("思考中…") : state === "done" ? t("完成") : t("待命");
}
function agCardState(status) {
  return status === "working" ? t("思考中…") : status === "done" ? t("完成") : t("等待");
}

function setHexStates(map) {
  for (const hex of $$("#hiveMap .hex")) {
    const id = hex.dataset.agent;
    hex.classList.toggle("active", map[id] === "active");
    hex.classList.toggle("done", map[id] === "done");
    const label = hex.querySelector("[data-status]");
    if (label) label.textContent = agState(map[id]);
  }
}

function renderHiveBoard() {
  const board = $("#hiveBoard");
  if (!hiveEntries.length) {
    board.innerHTML = `<div class="hive-empty muted small">${escapeHtml(t("发一个任务，蜂巢会把每个席位的产出贴在这里。"))}</div>`;
    return;
  }
  board.innerHTML = "";
  for (const entry of hiveEntries) {
    const meta = AGENT_META[entry.agent];
    const card = document.createElement("article");
    card.className = "hive-card";
    card.dataset.agent = entry.agent;
    const stateText = agCardState(entry.status);
    card.innerHTML = `
      <div class="hive-card-head">
        <span class="badge">${escapeHtml(t(meta.role))}</span>
        <strong>${meta.name}</strong>
        <span class="state ${entry.status}">${stateText}</span>
      </div>
      <div class="bubble-plain">${renderMarkdown(entry.content)}</div>`;
    board.appendChild(card);
  }
  board.scrollTop = board.scrollHeight;
}

function updateHiveEntry(agent, patch) {
  const entry = hiveEntries.find((e) => e.agent === agent);
  if (!entry) return;
  Object.assign(entry, patch);
  const card = $(`#hiveBoard .hive-card[data-agent="${agent}"]`);
  if (!card) {
    renderHiveBoard();
    return;
  }
  const state = card.querySelector(".state");
  if (state) {
    state.className = `state ${entry.status}`;
    state.textContent = agCardState(entry.status);
  }
  const body = card.querySelector(".bubble-plain");
  if (body) body.innerHTML = renderMarkdown(entry.content);
  const board = $("#hiveBoard");
  board.scrollTop = board.scrollHeight;
}

function stopHive() {
  if (hiveAbort) hiveAbort.abort();
}

function saveHiveToChat() {
  if (hiveRunning || !hiveEntries.length) return;
  const task = lastHiveTask || "Agent Hive";
  const summary = hiveEntries
    .filter((e) => e.content && e.content.trim())
    .map((e) => `【${t(AGENT_META[e.agent].role)} · ${AGENT_META[e.agent].name}】\n${e.content}`)
    .join("\n\n");
  if (!summary) return;
  const s = {
    id: newId(),
    title: task.replace(/\s+/g, " ").trim().slice(0, 18) || t("新对话"),
    messages: [
      { id: newId(), role: "user", content: task, at: new Date().toISOString() },
      { id: newId(), role: "assistant", content: summary, at: new Date().toISOString() },
    ],
    updatedAt: new Date().toISOString(),
  };
  sessionsStore.list.unshift(s);
  sessionsStore.activeId = s.id;
  chat = s.messages;
  saveChat();
  switchTab("chat");
  renderChat();
  toast(t("已保存为新对话"));
}

async function runHive(text) {
  if (hiveRunning) return;
  hiveRunning = true;
  lastHiveTask = text;
  hiveEntries = [];
  setHexStates({});
  renderHiveBoard();
  $("#hiveSend").classList.add("hidden");
  $("#hiveStop").classList.remove("hidden");
  const controller = new AbortController();
  hiveAbort = controller;
  try {
    const res = await fetch("/api/hive/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        task: text,
        mode: hiveMode,
        channel: {
          mode: settings.mode,
          baseUrl: settings.baseUrl,
          model: settings.model,
          apiKey: settings.apiKey,
        },
      }),
    });
    if (!res.ok || !res.body) {
      const info = await res.json().catch(() => ({}));
      throw new Error(info.error || `HTTP ${res.status}`);
    }
    for await (const ev of readSse(res)) {
      if (ev.type === "start") {
        hiveEntries = ev.agents.map((agent) => ({ agent, status: "waiting", content: "" }));
        renderHiveBoard();
      } else if (ev.type === "agent-start") {
        updateHiveEntry(ev.agent, { status: "working" });
        const states = {};
        for (const e of hiveEntries) {
          states[e.agent] = e.agent === ev.agent ? "active" : e.status === "done" ? "done" : "idle";
        }
        setHexStates(states);
      } else if (ev.type === "delta") {
        const entry = hiveEntries.find((e) => e.agent === ev.agent);
        if (entry) {
          entry.content += ev.delta;
          updateHiveEntry(ev.agent, {});
        }
      } else if (ev.type === "agent-done") {
        updateHiveEntry(ev.agent, { status: "done" });
        const states = {};
        for (const e of hiveEntries) states[e.agent] = e.status === "done" ? "done" : "idle";
        setHexStates(states);
      } else if (ev.type === "error") {
        throw new Error(ev.error);
      }
    }
  } catch (error) {
    if (error?.name !== "AbortError") toast(t("蜂巢出错：{0}", error.message));
  } finally {
    hiveRunning = false;
    hiveAbort = null;
    $("#hiveSend").classList.remove("hidden");
    $("#hiveStop").classList.add("hidden");
    saveHiveState();
  }
}

/* ───────────── 伙伴 Companion ───────────── */

function setBubble(text, pop = true) {
  const el = $("#companionBubble");
  el.innerHTML = renderMarkdown(text);
  if (pop) {
    el.classList.add("pop");
    setTimeout(() => el.classList.remove("pop"), 220);
  }
}

function petMood(mood, ms = 1500) {
  const pet = $("#pet");
  pet.classList.remove("happy", "thinking", "sleepy");
  if (mood) pet.classList.add(mood);
  clearTimeout(companionTimer);
  if (mood) companionTimer = setTimeout(() => pet.classList.remove(mood), ms);
}

function patPet() {
  companion.pats += 1;
  saveCompanion();
  petMood("happy", 700);
  setBubble(t(PAT_LINES[(companion.pats - 1) % PAT_LINES.length]));
}

function feedPet() {
  companion.treats = (companion.treats || 0) + 1;
  saveCompanion();
  petMood("happy", 750);
  setBubble(t("甜甜的，谢谢你。"));
}

function napPet() {
  companion.naps = (companion.naps || 0) + 1;
  saveCompanion();
  petMood("sleepy", 8000);
  setBubble(t("晚安，我眯一小会儿…"));
}

async function talkToPet(text) {
  if (companionBusy) return;
  companionBusy = true;
  $("#companionSend").disabled = true;
  petMood("thinking", 60000);
  setBubble(t("……让我想想。"), false);
  companion.chats.push({ role: "user", content: text });
  companion.lastTalk = new Date().toISOString();
  saveCompanion();
  let reply = "";
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        messages: companion.chats.slice(-10),
        channel: {
          mode: settings.mode,
          baseUrl: settings.baseUrl,
          model: settings.model,
          apiKey: settings.apiKey,
          system:
            "你是 Particle-1 的桌宠伙伴「小粒」，住在用户的手机里。你说话温柔、简短（不超过三句），带一点点俏皮，永远是 Particle-1 的小小陪伴。" +
            (settings.plugins.length
              ? "\n\n" + PLUGINS.filter((p) => settings.plugins.includes(p.id)).map((p) => p.prompt).join("\n\n")
              : ""),
        },
      }),
    });
    if (!res.ok || !res.body) {
      const info = await res.json().catch(() => ({}));
      throw new Error(info.error || `HTTP ${res.status}`);
    }
    for await (const ev of readSse(res)) {
      if (ev.delta) {
        reply += ev.delta;
        setBubble(reply, false);
      } else if (ev.error) {
        throw new Error(ev.error);
      }
    }
  } catch (error) {
    reply = reply || t("我刚刚走神了：{0}", error.message);
    setBubble(reply);
  } finally {
    if (!reply) reply = t("……嗯，我在听。");
    companion.chats.push({ role: "assistant", content: reply });
    saveCompanion();
    companionBusy = false;
    $("#companionSend").disabled = false;
    petMood("happy", 900);
  }
}

function showMemory() {
  const pats = companion.pats;
  const last = [...companion.chats].reverse().find((c) => c.role === "user");
  const when = companion.lastTalk ? new Date(companion.lastTalk).toLocaleString(settings.lang === "zh" ? "zh-CN" : settings.lang) : t("还没聊过");
  setBubble(
    t("我记得：你摸过我 **{0}** 次；最近一次说话是 {1}{2}。这些都只存在这台设备里。", pats, when, last ? t("，你说「{3}」", last.content.slice(0, 30)) : "") +
      (companion.treats || companion.naps ? `\n\n🍬 ${companion.treats || 0} · 💤 ${companion.naps || 0}` : "")
  );
}

/* ───────────── 快捷指令 ───────────── */

function allPresets() {
  return [
    ...DEFAULT_PRESETS.map((p) => ({ id: p.id, label: t(p.labelKey), text: p.text, builtin: true })),
    ...(settings.presets || []).map((p) => ({ id: p.id, label: p.label, text: p.text })),
  ];
}

function renderQuickChips() {
  const box = $("#quickChips");
  if (!box) return;
  const items = allPresets();
  box.innerHTML = items
    .map((i) => `<button type="button" data-prompt-id="${escapeHtml(i.id)}">${escapeHtml(i.label)}</button>`)
    .join("");
  box.querySelectorAll("[data-prompt-id]").forEach((b) =>
    b.addEventListener("click", () => {
      const item = items.find((x) => x.id === b.dataset.promptId);
      if (item) sendChat(item.text);
    })
  );
}

function renderPresets() {
  const box = $("#presetList");
  if (!box) return;
  const list = settings.presets || [];
  box.innerHTML = list
    .map(
      (p) => `<div class="preset-item">
        <div class="p-info"><strong>${escapeHtml(p.label)}</strong><span>${escapeHtml(p.text)}</span></div>
        <button class="btn small-btn" type="button" data-preset-edit="${escapeHtml(p.id)}">${escapeHtml(t("编辑"))}</button>
        <button class="btn small-btn danger" type="button" data-preset-del="${escapeHtml(p.id)}">${escapeHtml(t("删"))}</button>
      </div>`
    )
    .join("");
  box.querySelectorAll("[data-preset-del]").forEach((b) =>
    b.addEventListener("click", () => {
      settings.presets = (settings.presets || []).filter((p) => p.id !== b.dataset.presetDel);
      if (editingPresetId === b.dataset.presetDel) editingPresetId = null;
      saveSettings();
      renderPresets();
      renderQuickChips();
    })
  );
  box.querySelectorAll("[data-preset-edit]").forEach((b) =>
    b.addEventListener("click", () => {
      const p = (settings.presets || []).find((x) => x.id === b.dataset.presetEdit);
      if (!p) return;
      editingPresetId = p.id;
      $("#presetLabel").value = p.label;
      $("#presetText").value = p.text;
      $("#presetLabel").focus();
    })
  );
}

/* ───────────── 插件市场 ───────────── */

function renderPlugins() {
  const grid = $("#pluginGrid");
  if (!grid) return;
  grid.innerHTML = PLUGINS.map((p) => {
    const on = settings.plugins.includes(p.id);
    return `<div class="plugin-card ${on ? "installed" : ""}">
      <span class="p-ico">${p.icon}</span>
      <div class="p-text"><strong>${escapeHtml(t(p.name))}</strong><span>${escapeHtml(t(p.desc))}</span></div>
      <button class="p-toggle" type="button" data-plugin="${p.id}">${on ? "已安装" : "安装"}</button>
    </div>`;
  }).join("");
  grid.querySelectorAll("[data-plugin]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.plugin;
      const wasOn = settings.plugins.includes(id);
      settings.plugins = wasOn ? settings.plugins.filter((x) => x !== id) : [...settings.plugins, id];
      saveSettings();
      renderPlugins();
      renderPluginChips();
      toast(wasOn ? t("插件已卸下") : t("插件已安装"));
    });
  });
}

function renderPluginChips() {
  const box = $("#pluginChips");
  if (!box) return;
  const active = PLUGINS.filter((p) => settings.plugins.includes(p.id));
  box.classList.toggle("hidden", !active.length);
  box.innerHTML = active.map((p) => `<button type="button">${p.icon} ${p.name}</button>`).join("");
  box.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => switchTab("settings")));
}

/* ───────────── MCP 服务器 ───────────── */

let mcpServers = [];

async function loadMcp() {
  try {
    const res = await fetch("/api/mcp");
    if (!res.ok) return;
    const data = await res.json();
    mcpServers = data.servers || [];
    renderMcp();
  } catch {
    // 网关不在线时忽略
  }
}

async function saveMcp() {
  try {
    await fetch("/api/mcp", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ servers: mcpServers }),
    });
  } catch {
    // 忽略保存失败，下次渲染会提示
  }
}

function setMcpStatus(id, text, cls = "") {
  const el = document.querySelector(`[data-mcp-status="${id}"]`);
  if (!el) return;
  el.className = `mcp-status ${cls}`;
  el.textContent = text;
}

async function testMcp(id) {
  const server = mcpServers.find((s) => s.id === id);
  if (!server) return;
  setMcpStatus(id, t("连接中…"));
  try {
    const res = await fetch("/api/mcp/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ server }),
    });
    const data = await res.json();
    if (!data.ok) {
      setMcpStatus(id, t("连接失败：{0}", data.error || "?"), "err");
      return;
    }
    const names = (data.tools || []).map((tool) => tool.name).join(", ") || "—";
    setMcpStatus(
      id,
      `${t("连接成功")}${data.serverInfo?.name ? ` · ${data.serverInfo.name}` : ""} · ${data.tools?.length || 0}${t("个工具：")}${names}`,
      "ok"
    );
  } catch (error) {
    setMcpStatus(id, t("连接失败：{0}", error.message), "err");
  }
}

function renderMcp() {
  const box = $("#mcpList");
  if (!box) return;
  box.innerHTML = mcpServers
    .map(
      (s) => `<div class="mcp-item">
        <div class="mcp-item-head">
          <strong>${escapeHtml(s.name)}</strong>
          <code>${escapeHtml([s.command, ...(s.args || [])].join(" "))}</code>
          <button class="btn small-btn" data-mcp-test="${s.id}" type="button">测试</button>
          <button class="btn small-btn danger" data-mcp-del="${s.id}" type="button">删除</button>
        </div>
        <div class="mcp-status" data-mcp-status="${s.id}"></div>
      </div>`
    )
    .join("");
  box.querySelectorAll("[data-mcp-test]").forEach((btn) =>
    btn.addEventListener("click", () => testMcp(btn.dataset.mcpTest))
  );
  box.querySelectorAll("[data-mcp-del]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      mcpServers = mcpServers.filter((s) => s.id !== btn.dataset.mcpDel);
      await saveMcp();
      renderMcp();
      toast(t("已删除 MCP 服务器"));
    })
  );
}

/* ───────────── Tavern 角色卡 ───────────── */

function updateCharacterChip() {
  const c = activeCharacter();
  const chip = $("#characterChip");
  if (chip) chip.textContent = `${c ? c.emoji || "🎭" : "🎭"} ${c ? c.name : "Particle-1"}`;
}

function renderCharList() {
  const box = $("#charList");
  if (!box) return;
  const activeId = settings.characterId || "";
  const rows = [
    `<div class="char-item ${activeId === "" ? "active" : ""}">
      <span class="c-emoji">🎭</span>
      <div class="c-text"><strong>${escapeHtml(t("Particle-1（默认）"))}</strong><span>${escapeHtml(t("就是 Particle-1 本人，不带额外人设"))}</span></div>
      <div class="c-actions"><button class="btn small-btn" type="button" data-char-use="">${activeId === "" ? escapeHtml(t("使用中")) : escapeHtml(t("使用"))}</button></div>
    </div>`,
  ];
  for (const c of characters) {
    const on = activeId === c.id;
    rows.push(`<div class="char-item ${on ? "active" : ""}">
      <span class="c-emoji">${escapeHtml(c.emoji || "🎭")}</span>
      <div class="c-text"><strong>${escapeHtml(c.name)}</strong><span>${escapeHtml(c.description || "—")}</span></div>
      <div class="c-actions">
        <button class="btn small-btn" type="button" data-char-use="${c.id}">${on ? escapeHtml(t("使用中")) : escapeHtml(t("使用"))}</button>
        <button class="btn small-btn" type="button" data-char-export="${c.id}">${escapeHtml(t("导出"))}</button>
        <button class="btn small-btn danger" type="button" data-char-del="${c.id}">${escapeHtml(t("删"))}</button>
      </div>
    </div>`);
  }
  box.innerHTML = rows.join("");
  box.querySelectorAll("[data-char-use]").forEach((b) =>
    b.addEventListener("click", () => selectCharacter(b.dataset.charUse))
  );
  box.querySelectorAll("[data-char-export]").forEach((b) =>
    b.addEventListener("click", () => exportCharacter(b.dataset.charExport))
  );
  box.querySelectorAll("[data-char-del]").forEach((b) =>
    b.addEventListener("click", () => {
      characters = characters.filter((c) => c.id !== b.dataset.charDel);
      if (settings.characterId === b.dataset.charDel) settings.characterId = "";
      saveCharacters();
      saveSettings();
      renderCharList();
      updateCharacterChip();
      toast(t("角色已删除"));
    })
  );
}

function selectCharacter(id) {
  settings.characterId = id || "";
  saveSettings();
  const c = activeCharacter();
  updateCharacterChip();
  renderCharList();
  closeSheet();
  switchTab("chat");
  if (c) {
    if (c.firstMes) {
      chat.push({ id: uid(), role: "assistant", content: c.firstMes, at: new Date().toISOString() });
      saveChat();
      renderChat();
    }
    toast(t("已切换到「{0}」", c.name));
  } else {
    toast(t("已切回 Particle-1"));
  }
}

function openSheet() {
  renderCharList();
  $("#charForm").classList.add("hidden");
  $("#sheetBackdrop").classList.remove("hidden");
}

function closeSheet() {
  $("#sheetBackdrop").classList.add("hidden");
}

function exportCharacter(id) {
  const c = characters.find((x) => x.id === id);
  if (!c) return;
  const card = {
    spec: "chara_card_v2",
    spec_version: "2.0",
    data: {
      name: c.name,
      description: c.description || "",
      personality: c.personality || "",
      scenario: c.scenario || "",
      first_mes: c.firstMes || "",
      mes_example: c.mesExample || "",
    },
  };
  const blob = new Blob([JSON.stringify(card, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${c.name || "character"}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(t("角色卡已导出"));
}

function importCharacterText(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    toast(t("导入失败：不是合法的 JSON"));
    return;
  }
  const data = raw?.data && typeof raw.data === "object" ? raw.data : raw;
  const name = String(data.name || data.char_name || "").trim();
  if (!name) {
    toast(t("导入失败：缺少角色名"));
    return;
  }
  characters.push({
    id: uid(),
    name,
    emoji: String(data.emoji || "🎭").slice(0, 4),
    description: String(data.description || data.char_persona || "").slice(0, 2000),
    personality: String(data.personality || "").slice(0, 1000),
    scenario: String(data.scenario || "").slice(0, 1000),
    firstMes: String(data.first_mes || data.char_greeting || "").slice(0, 2000),
    mesExample: String(data.mes_example || "").slice(0, 2000),
  });
  saveCharacters();
  renderCharList();
  toast(t("已导入角色「{0}」", name));
}

/* ───────────── 加密回放 ───────────── */

async function shareReplay() {
  if (!chat.length) {
    toast(t("还没有可回放的对话"));
    return;
  }
  try {
    const rawKey = crypto.getRandomValues(new Uint8Array(16));
    const key = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const payload = {
      title: "Particle-1 对话记录",
      createdAt: new Date().toISOString(),
      messages: chat.map(({ role, content }) => ({ role, content })),
    };
    const cipher = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(payload)))
    );
    const toB64 = (bytes) => btoa(String.fromCharCode(...bytes));
    const res = await fetch("/api/replay", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ iv: toB64(iv), ciphertext: toB64(cipher) }),
    });
    if (!res.ok) {
      const info = await res.json().catch(() => ({}));
      throw new Error(info.error || `HTTP ${res.status}`);
    }
    const { id } = await res.json();
    const link = `${location.origin}/replay.html#${id}.${toB64(rawKey)}`;
    const box = $("#replayResult");
    box.classList.remove("hidden");
    box.innerHTML = `<input id="replayLinkInput" readonly value="${escapeHtml(link)}"><div class="actions"><span class="muted small">${escapeHtml(t("密钥在链接 # 后面，服务器只保存密文"))}</span><button class="btn small-btn primary" id="replayCopy" type="button">${escapeHtml(t("复制链接"))}</button></div>`;
    box.querySelector("#replayCopy").addEventListener("click", async () => {
      if (await copyText(link)) {
        toast(t("回放链接已复制"));
      } else {
        box.querySelector("#replayLinkInput").select();
        toast(t("请手动复制链接"));
      }
    });
    box.querySelector("#replayLinkInput").addEventListener("focus", (e) => e.target.select());
    toast(t("已生成加密回放链接"));
  } catch (error) {
    toast(t("生成失败：{0}", error.message));
  }
}

/* ───────────── 伙伴明信片 ───────────── */

async function sharePostcard() {
  const W = 720;
  const H = 960;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#171a3d");
  bg.addColorStop(0.55, "#0a0c18");
  bg.addColorStop(1, "#071521");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = (x, y, r, color) => {
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, color);
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  glow(360, 340, 300, "rgba(139,124,255,0.42)");
  glow(640, 140, 220, "rgba(34,211,238,0.2)");
  // stars
  for (let i = 0; i < 60; i += 1) {
    const x = Math.floor(Math.random() * W);
    const y = Math.floor(Math.random() * H);
    const r = Math.random() * 1.8 + 0.4;
    ctx.fillStyle = `rgba(255,255,255,${0.18 + Math.random() * 0.45})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const font = "'Segoe UI', 'Microsoft YaHei', 'PingFang SC', sans-serif";
  // pet face
  const cx = 360;
  const cy = 400;
  const coreGrad = ctx.createLinearGradient(cx - 110, cy - 110, cx + 110, cy + 110);
  coreGrad.addColorStop(0, "#a78bfa");
  coreGrad.addColorStop(1, "#22d3ee");
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 108, 0, Math.PI * 2);
  ctx.fill();
  // eyes
  ctx.fillStyle = "#0c1020";
  ctx.beginPath();
  ctx.ellipse(cx - 34, cy - 12, 9, 15, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx + 34, cy - 12, 9, 15, 0, 0, Math.PI * 2);
  ctx.fill();
  // smile
  ctx.strokeStyle = "#0c1020";
  ctx.lineWidth = 7;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(cx, cy + 12, 26, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
  // highlight
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.beginPath();
  ctx.ellipse(cx - 42, cy - 52, 26, 14, -0.5, 0, Math.PI * 2);
  ctx.fill();
  // orbit dots
  [[cx - 150, cy - 70, 8], [cx + 158, cy + 40, 10], [cx + 96, cy + 150, 6]].forEach(([x, y, r]) => {
    ctx.fillStyle = "#e9d5ff";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  });

  // title
  ctx.textBaseline = "top";
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.font = `700 36px ${font}`;
  ctx.fillText(t("来自小粒的明信片"), 56, 92);
  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.font = `500 18px ${font}`;
  ctx.fillText(t("Particle-1 Pocket · 口袋里的桌宠伙伴"), 56, 146);

  // message bubble text: use last companion bubble text, fallback line
  let message = ($("#companionBubble")?.innerText || "").trim();
  if (!message) message = t("我在这儿呢。想聊天，还是只想发会儿呆？");
  message = message.replace(/\s+/g, " ").slice(0, 120);
  ctx.font = `500 22px ${font}`;
  const lines = wrapCanvasText(ctx, message, W - 160, 4);
  const boxH = 44 + lines.length * 34;
  const by = 640;
  ctx.fillStyle = "rgba(255,255,255,0.07)";
  ctx.beginPath();
  ctx.roundRect(56, by, W - 112, boxH, 22);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.font = `500 22px ${font}`;
  lines.forEach((line, i) => ctx.fillText(line, 82, by + 24 + i * 34));

  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.font = `500 17px ${font}`;
  ctx.fillText(`${new Date().toLocaleDateString(settings.lang === "zh" ? "zh-CN" : settings.lang)} · ${t("Particle-1 · 由 Particle AI 创造 · 口袋版")}`, 56, H - 64);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) {
    toast(t("生成失败：{0}", "canvas"));
    return;
  }
  const file = new File([blob], `particle-postcard-${Date.now()}.png`, { type: "image/png" });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: "来自小粒的明信片" });
      return;
    }
  } catch {
    // 取消分享或环境不支持，回退下载
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(t("明信片已生成"));
}

/* ───────────── 分享卡片 ───────────── */

function wrapCanvasText(ctx, text, maxWidth, maxLines) {
  const lines = [];
  for (const paragraph of String(text).split("\n")) {
    if (lines.length >= maxLines) break;
    if (!paragraph.trim()) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const ch of paragraph) {
      if (ctx.measureText(line + ch).width > maxWidth && line) {
        lines.push(line);
        line = ch;
        if (lines.length >= maxLines) break;
      } else {
        line += ch;
      }
    }
    if (lines.length < maxLines && line) lines.push(line);
  }
  if (lines.length >= maxLines) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.slice(0, Math.max(0, last.length - 1)) + "…";
  }
  return lines.slice(0, maxLines);
}

async function shareCard() {
  if (!chat.length) {
    toast(t("还没有可生成的对话"));
    return;
  }
  const W = 720;
  const H = 960;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#141633");
  bg.addColorStop(0.55, "#0a0c18");
  bg.addColorStop(1, "#071521");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = (x, y, r, color) => {
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, color);
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  glow(120, 80, 300, "rgba(139,124,255,0.45)");
  glow(660, 200, 280, "rgba(34,211,238,0.28)");
  glow(360, 980, 380, "rgba(139,124,255,0.22)");

  const font = "'Segoe UI', 'Microsoft YaHei', 'PingFang SC', sans-serif";
  ctx.textBaseline = "top";
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.font = `700 34px ${font}`;
  ctx.fillText("Particle-1", 56, 54);
  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.font = `500 19px ${font}`;
  ctx.fillText(t("口袋版 · 对话分享卡片"), 56, 98);

  const lastUser = [...chat].reverse().find((m) => m.role === "user");
  const lastAi = [...chat].reverse().find((m) => m.role === "assistant" && m.content && !m.streaming);

  let y = 160;
  const drawPanel = (label, text, accent) => {
    const x = 48;
    const w = W - 96;
    ctx.font = `600 18px ${font}`;
    ctx.fillStyle = accent;
    ctx.fillText(label, x + 28, y);
    const bodyFont = `500 23px ${font}`;
    ctx.font = bodyFont;
    const lines = wrapCanvasText(ctx, text, w - 56, label === "你" ? 3 : 10);
    const lineH = 36;
    const panelH = 58 + lines.length * lineH;
    ctx.fillStyle = "rgba(255,255,255,0.065)";
    ctx.beginPath();
    ctx.roundRect(x, y - 6, w, panelH, 22);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.1)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.font = bodyFont;
    lines.forEach((line, i) => ctx.fillText(line, x + 28, y + 34 + i * lineH));
    y += panelH + 26;
  };
  if (lastUser) drawPanel("你", lastUser.content, "rgba(167,139,250,0.95)");
  if (lastAi) drawPanel("Particle-1", lastAi.content, "rgba(103,232,249,0.95)");

  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.font = `500 17px ${font}`;
  ctx.fillText(t("Particle-1 · 由 Particle AI 创造 · 口袋版"), 56, H - 64);
  ctx.fillStyle = "rgba(255,255,255,0.3)";
  ctx.fillText(new Date().toLocaleDateString("zh-CN"), W - 168, H - 64);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) {
    toast(t("生成分享卡片失败"));
    return;
  }
  const file = new File([blob], `particle-1-card-${Date.now()}.png`, { type: "image/png" });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: "Particle-1 分享卡片" });
      return;
    }
  } catch {
    // 取消分享或环境不支持，回退为下载
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(t("已生成分享卡片"));
}

/* ───────────── 多会话与朗读 ───────────── */

function formatSessionTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(settings.lang === "zh" ? "zh-CN" : settings.lang, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function renderSessions() {
  const box = $("#sessionList");
  if (!box) return;
  if (!sessionsStore.list.length) {
    box.innerHTML = `<div class="hive-empty muted small">${escapeHtml(t("还没有历史会话"))}</div>`;
    return;
  }
  const query = ($("#sessionSearch")?.value || "").trim().toLowerCase();
  let list = [...sessionsStore.list].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  if (query) {
    list = list.filter(
      (s) =>
        String(s.title || "").toLowerCase().includes(query) ||
        s.messages.some((m) => String(m.content || "").toLowerCase().includes(query))
    );
  }
  if (!list.length) {
    box.innerHTML = `<div class="hive-empty muted small">${escapeHtml(t("没有匹配的会话"))}</div>`;
    return;
  }
  box.innerHTML = list
    .map((s) => {
      const on = s.id === sessionsStore.activeId;
      const title = s.title || t("新对话");
      return `<div class="char-item ${on ? "active" : ""}">
        <span class="c-emoji">💬</span>
        <div class="c-text"><strong>${escapeHtml(title)}</strong><span>${s.messages.length} · ${escapeHtml(formatSessionTime(s.updatedAt))}</span></div>
        <div class="c-actions">
          <button class="btn small-btn" type="button" data-session-open="${s.id}">${on ? escapeHtml(t("使用中")) : escapeHtml(t("使用"))}</button>
          <button class="btn small-btn" type="button" data-session-rename="${s.id}">${escapeHtml(t("重命名"))}</button>
          <button class="btn small-btn danger" type="button" data-session-del="${s.id}">${escapeHtml(t("删"))}</button>
        </div>
      </div>`;
    })
    .join("");
  box.querySelectorAll("[data-session-open]").forEach((b) =>
    b.addEventListener("click", () => switchSession(b.dataset.sessionOpen))
  );
  box.querySelectorAll("[data-session-rename]").forEach((b) =>
    b.addEventListener("click", () => {
      const s = sessionsStore.list.find((x) => x.id === b.dataset.sessionRename);
      if (!s) return;
      const name = window.prompt(t("重命名"), s.title || "");
      if (name && name.trim()) {
        s.title = name.trim().slice(0, 30);
        localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessionsStore));
        renderSessions();
      }
    })
  );
  box.querySelectorAll("[data-session-del]").forEach((b) =>
    b.addEventListener("click", () => deleteSession(b.dataset.sessionDel))
  );
}

function openSessions() {
  renderSessions();
  $("#sessionsBackdrop").classList.remove("hidden");
}
function closeSessions() {
  $("#sessionsBackdrop").classList.add("hidden");
}

function switchSession(id) {
  if (busyChat) {
    toast(t("正在回复中，暂时不能切换会话"));
    return;
  }
  const s = sessionsStore.list.find((x) => x.id === id);
  if (!s) return;
  activeSessionRecord().draft = $("#chatInput").value;
  sessionsStore.activeId = s.id;
  chat = s.messages;
  localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessionsStore));
  const input = $("#chatInput");
  input.value = s.draft || "";
  autoGrow(input);
  renderChat();
  closeSessions();
  toast(t("已切换到「{0}」", s.title || t("新对话")));
}

function newSession() {
  if (busyChat) {
    toast(t("正在回复中，暂时不能切换会话"));
    return;
  }
  activeSessionRecord().draft = $("#chatInput").value;
  const s = { id: newId(), title: t("新对话"), messages: [], draft: "", updatedAt: new Date().toISOString() };
  sessionsStore.list.unshift(s);
  sessionsStore.activeId = s.id;
  chat = s.messages;
  const input = $("#chatInput");
  input.value = "";
  autoGrow(input);
  saveChat();
  renderChat();
  closeSessions();
  switchTab("chat");
}

function deleteSession(id) {
  sessionsStore.list = sessionsStore.list.filter((x) => x.id !== id);
  if (!sessionsStore.list.length) {
    sessionsStore.list.push({ id: newId(), title: t("新对话"), messages: [], updatedAt: new Date().toISOString() });
  }
  if (sessionsStore.activeId === id) {
    sessionsStore.activeId = sessionsStore.list[0].id;
    chat = sessionsStore.list[0].messages;
  }
  localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessionsStore));
  renderSessions();
  renderChat();
  toast(t("已删除会话"));
}

function speakReply(text) {
  if (!settings.tts || !("speechSynthesis" in window)) return;
  const plain = String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#*`>_~|-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
  if (!plain) return;
  const map = { zh: "zh-CN", en: "en-US", ja: "ja-JP", ko: "ko-KR", ru: "ru-RU", es: "es-ES" };
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(plain);
    utter.lang = map[settings.lang] || "zh-CN";
    window.speechSynthesis.speak(utter);
  } catch {
    // 某些环境没有可用的语音引擎
  }
}

function exportBackup() {
  const { apiKey, ...safeSettings } = settings;
  const data = {
    app: "particle-pocket",
    exportedAt: new Date().toISOString(),
    settings: safeSettings,
    sessions: sessionsStore,
    characters,
    companion,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `particle-pocket-backup-${Date.now()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(t("备份已导出"));
}

function importBackupText(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    toast(t("导入失败：备份文件不合法"));
    return;
  }
  if (!data || typeof data !== "object" || (!data.settings && !data.sessions && !data.characters)) {
    toast(t("导入失败：备份文件不合法"));
    return;
  }
  try {
    if (data.settings && typeof data.settings === "object") {
      settings = { ...DEFAULTS, ...data.settings, apiKey: settings.apiKey };
      if (!Array.isArray(settings.plugins)) settings.plugins = [];
      saveSettings();
    }
    if (data.sessions && Array.isArray(data.sessions.list) && data.sessions.list.length) {
      for (const s of data.sessions.list) if (!Array.isArray(s.messages)) s.messages = [];
      sessionsStore = data.sessions;
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessionsStore));
      chat = activeSessionMessages();
    }
    if (Array.isArray(data.characters)) {
      characters = data.characters;
      saveCharacters();
    }
    if (data.companion && typeof data.companion === "object") {
      companion = {
        chats: Array.isArray(data.companion.chats) ? data.companion.chats : [],
        pats: Number(data.companion.pats) || 0,
        treats: Number(data.companion.treats) || 0,
        naps: Number(data.companion.naps) || 0,
        lastTalk: data.companion.lastTalk || null,
      };
      saveCompanion();
    }
    applyTheme();
    applyI18n();
    fillSettings();
    renderChat();
    refreshDynamicUI();
    toast(t("备份已恢复"));
  } catch {
    toast(t("导入失败：备份文件不合法"));
  }
}

/* ───────────── 设置 ───────────── */

function refreshModePill() {
  const pill = $("#modePill");
  const isOpenAi = settings.mode === "openai";
  pill.classList.toggle("online", isOpenAi);
  pill.querySelector(".dot").style.background = "";
  $("#modePillText").textContent = isOpenAi
    ? `${t("OpenAI 兼容")} · ${settings.model || t("未选模型")}`
    : t("演示模式");
}

function fillSettings() {
  $("#cfgBaseUrl").value = settings.baseUrl || "";
  $("#cfgApiKey").value = settings.apiKey || "";
  $("#cfgApiKey").placeholder = settings.apiKey ? t("已保存") : "sk-…";
  $("#cfgModel").value = settings.model || "";
  $("#cfgSystem").value = settings.system || "";
  $$("#modeSwitch button").forEach((b) => b.classList.toggle("active", b.dataset.mode === settings.mode));
  $$("#themeSwitch button").forEach((b) => b.classList.toggle("active", b.dataset.theme === settings.theme));
  $$("#accentSwatches button").forEach((b) => b.classList.toggle("active", b.dataset.accent === settings.accent));
  $("#pcGateway").value = settings.gateway || "";
  $("#pcToken").value = settings.token || "";
  $("#simpleSwitch").classList.toggle("on", Boolean(settings.simple));
  $("#simpleSwitch").setAttribute("aria-checked", String(Boolean(settings.simple)));
  $("#ttsSwitch").classList.toggle("on", Boolean(settings.tts));
  $("#ttsSwitch").setAttribute("aria-checked", String(Boolean(settings.tts)));
  renderPlugins();
  renderPluginChips();
  renderQuickChips();
  renderPresets();
  updateCharacterChip();
  renderLangGrid();
  refreshModePill();
  if (!remoteSource) setRemoteStatus(remoteStatus, remoteStatus === "online" ? t("已连接") : t("未连接"));
}

function refreshDynamicUI() {
  applySimpleMode();
  refreshModePill();
  renderChat();
  renderRemote();
  renderPlugins();
  renderPluginChips();
  renderQuickChips();
  renderPresets();
  renderCharList();
  updateCharacterChip();
  renderQueue();
  renderMcp();
  renderSessions();
  if (!companion.chats.length) setBubble(t("我在这儿呢。想聊天，还是只想发会儿呆？"), false);
  if (remoteStatus === "online") setRemoteStatus("online", t("已连接"));
  else if (remoteStatus === "offline") setRemoteStatus("offline", t("未连接"));
  hiveEntries = [];
  renderHiveBoard();
  setHexStates({});
}

function applySimpleMode() {
  const simple = Boolean(settings.simple);
  $$('.tab[data-tab="hive"], .tab[data-tab="companion"]').forEach((b) => b.classList.toggle("hidden", simple));
  const active = $(".tab.active")?.dataset.tab;
  if (simple && (active === "hive" || active === "companion")) switchTab("chat");
}

function saveSettingsFromForm() {
  settings.baseUrl = $("#cfgBaseUrl").value.trim() || DEFAULTS.baseUrl;
  const key = $("#cfgApiKey").value.trim();
  if (key) settings.apiKey = key;
  settings.model = $("#cfgModel").value.trim() || DEFAULTS.model;
  settings.system = $("#cfgSystem").value.trim();
  settings.gateway = $("#pcGateway").value.trim();
  settings.token = $("#pcToken").value.trim();
  saveSettings();
  fillSettings();
  refreshModePill();
  $("#cfgSaved").textContent = t("已保存");
  setTimeout(() => ($("#cfgSaved").textContent = ""), 1800);
}

/* ───────────── 启动与事件绑定 ───────────── */

function switchTab(tab) {
  if (settings.simple && (tab === "hive" || tab === "companion")) tab = "chat";
  $$(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  $$(".view").forEach((v) => v.classList.toggle("hidden", v.id !== `view-${tab}`));
  if (tab === "pc" && (remoteStatus === "offline" || remoteStatus === "connecting")) {
    connectRemote(true);
  }
  if (tab === "companion" && !companion.chats.length) {
    setBubble(t("我在这儿呢。想聊天，还是只想发会儿呆？"), false);
  }
}

function bind() {
  $$(".tab").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));

  const form = $("#chatForm");
  const input = $("#chatInput");
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text && !pendingImages.length) return;
    input.value = "";
    autoGrow(input);
    activeSessionRecord().draft = "";
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessionsStore));
    sendChat(text);
  });
  let draftTimer = null;
  input.addEventListener("input", () => {
    autoGrow(input);
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      activeSessionRecord().draft = input.value;
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessionsStore));
    }, 250);
  });
  input.addEventListener("paste", async (e) => {
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    await addAttachments(files);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  $("#stopBtn").addEventListener("click", () => {
    if (currentChatAbort) currentChatAbort.abort();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  });
  $("#sessionsBtn").addEventListener("click", openSessions);
  $("#sessionsClose").addEventListener("click", closeSessions);
  $("#sessionsBackdrop").addEventListener("click", (e) => {
    if (e.target === $("#sessionsBackdrop")) closeSessions();
  });
  $("#sessionNew").addEventListener("click", newSession);
  $("#sessionSearch").addEventListener("input", renderSessions);
  $("#backupExport").addEventListener("click", exportBackup);
  $("#backupImport").addEventListener("click", () => $("#backupFile").click());
  $("#backupFile").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    importBackupText(await file.text());
    e.target.value = "";
  });
  $("#ttsSwitch").addEventListener("click", () => {
    settings.tts = !settings.tts;
    saveSettings();
    fillSettings();
    if (!settings.tts && "speechSynthesis" in window) window.speechSynthesis.cancel();
  });
  $("#shareBtn").addEventListener("click", exportConversation);
  useVoiceInput();
  $("#attachBtn").addEventListener("click", () => $("#attachFile").click());
  $("#attachFile").addEventListener("change", async (e) => {
    if (e.target.files?.length) await addAttachments(e.target.files);
    e.target.value = "";
  });
  $("#cfgTest").addEventListener("click", testChannel);

  $("#modePill").addEventListener("click", () => switchTab("settings"));

  $$("#providerChips button").forEach((b) =>
    b.addEventListener("click", () => {
      settings.mode = "openai";
      settings.baseUrl = b.dataset.base;
      settings.model = b.dataset.model;
      saveSettings();
      fillSettings();
      toast(`${b.textContent} · ${b.dataset.model}`);
    })
  );

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeSheet();
      closeSessions();
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      switchTab("chat");
      $("#chatInput").focus();
    }
  });

  $("#presetAdd").addEventListener("click", () => {
    const label = $("#presetLabel").value.trim();
    const text = $("#presetText").value.trim();
    if (!label || !text) return;
    const beingEdited = editingPresetId;
    if (beingEdited) {
      settings.presets = (settings.presets || []).map((p) =>
        p.id === beingEdited ? { ...p, label: label.slice(0, 20), text: text.slice(0, 500) } : p
      );
      editingPresetId = null;
    } else {
      settings.presets = [...(settings.presets || []), { id: uid(), label: label.slice(0, 20), text: text.slice(0, 500) }];
    }
    saveSettings();
    $("#presetLabel").value = "";
    $("#presetText").value = "";
    renderPresets();
    renderQuickChips();
    toast(t("已添加指令"));
  });

  const chatBox = $("#chatMessages");
  chatBox.addEventListener("scroll", () => {
    const nearBottom = chatBox.scrollHeight - chatBox.scrollTop - chatBox.clientHeight < 80;
    stickToBottom = nearBottom;
    $("#jumpBottom").classList.toggle("hidden", nearBottom);
  });
  $("#jumpBottom").addEventListener("click", () => {
    stickToBottom = true;
    chatBox.scrollTop = chatBox.scrollHeight;
    $("#jumpBottom").classList.add("hidden");
  });
  $("#petPostcard").addEventListener("click", sharePostcard);

  const hiveForm = $("#hiveForm");
  const hiveInput = $("#hiveInput");
  hiveForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = hiveInput.value.trim();
    if (!text || hiveRunning) return;
    hiveInput.value = "";
    autoGrow(hiveInput);
    runHive(text);
  });
  hiveInput.addEventListener("input", () => autoGrow(hiveInput));
  hiveInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      hiveForm.requestSubmit();
    }
  });
  $("#hiveStop").addEventListener("click", stopHive);
  $("#hiveSave").addEventListener("click", saveHiveToChat);
  $("#hiveClear").addEventListener("click", () => {
    if (hiveRunning) return;
    hiveEntries = [];
    localStorage.removeItem(HIVE_KEY);
    setHexStates({});
    renderHiveBoard();
  });
  $$("#hiveMode button").forEach((b) =>
    b.addEventListener("click", () => {
      hiveMode = b.dataset.hiveMode;
      $$("#hiveMode button").forEach((x) => x.classList.toggle("active", x === b));
    })
  );

  const pet = $("#pet");
  pet.addEventListener("click", patPet);
  pet.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      patPet();
    }
  });
  $("#petPat").addEventListener("click", patPet);
  $("#petTreat").addEventListener("click", feedPet);
  $("#petNap").addEventListener("click", napPet);
  $("#petMemoryBtn").addEventListener("click", showMemory);
  const companionForm = $("#companionForm");
  const companionInput = $("#companionInput");
  companionForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = companionInput.value.trim();
    if (!text || companionBusy) return;
    companionInput.value = "";
    autoGrow(companionInput);
    talkToPet(text);
  });
  companionInput.addEventListener("input", () => autoGrow(companionInput));
  companionInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      companionForm.requestSubmit();
    }
  });

  $("#pcConnect").addEventListener("click", () => {
    settings.gateway = $("#pcGateway").value.trim();
    settings.token = $("#pcToken").value.trim();
    saveSettings();
    connectRemote();
  });

  const remoteForm = $("#remoteForm");
  const remoteInput = $("#remoteInput");
  remoteForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = remoteInput.value.trim();
    if (!text || busyRemote) return;
    remoteInput.value = "";
    autoGrow(remoteInput);
    if (remoteStatus !== "online") connectRemote(true).then(() => sendRemote(text));
    else sendRemote(text);
  });
  remoteInput.addEventListener("input", () => autoGrow(remoteInput));
  remoteInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      remoteForm.requestSubmit();
    }
  });

  $$("#modeSwitch button").forEach((b) =>
    b.addEventListener("click", () => {
      settings.mode = b.dataset.mode;
      saveSettings();
      $$("#modeSwitch button").forEach((x) => x.classList.toggle("active", x === b));
      refreshModePill();
      if (settings.mode === "openai" && !settings.apiKey) toast("别忘了填 API Key");
    })
  );

  $$("#accentSwatches button").forEach((b) =>
    b.addEventListener("click", () => {
      settings.accent = b.dataset.accent;
      saveSettings();
      applyTheme();
      $$("#accentSwatches button").forEach((x) => x.classList.toggle("active", x === b));
    })
  );

  $$("#themeSwitch button").forEach((b) =>
    b.addEventListener("click", () => {
      settings.theme = b.dataset.theme;
      saveSettings();
      applyTheme();
      $$("#themeSwitch button").forEach((x) => x.classList.toggle("active", x === b));
    })
  );

  $("#characterChip").addEventListener("click", openSheet);
  $("#sheetClose").addEventListener("click", closeSheet);
  $("#sheetBackdrop").addEventListener("click", (e) => {
    if (e.target === $("#sheetBackdrop")) closeSheet();
  });
  $("#charNew").addEventListener("click", () => {
    ["#charName", "#charEmoji", "#charDesc", "#charPersonality", "#charFirst"].forEach((s) => {
      $(s).value = "";
    });
    $("#charForm").classList.remove("hidden");
    $("#charName").focus();
  });
  $("#charCancel").addEventListener("click", () => $("#charForm").classList.add("hidden"));
  $("#charSave").addEventListener("click", () => {
    const name = $("#charName").value.trim();
    if (!name) {
      toast(t("先给角色起个名字"));
      return;
    }
    characters.push({
      id: uid(),
      name,
      emoji: $("#charEmoji").value.trim().slice(0, 4) || "🎭",
      description: $("#charDesc").value.trim(),
      personality: $("#charPersonality").value.trim(),
      firstMes: $("#charFirst").value.trim(),
    });
    saveCharacters();
    $("#charForm").classList.add("hidden");
    renderCharList();
    toast(t("已保存角色「{0}」", name));
  });
  $("#charImportBtn").addEventListener("click", () => $("#charImportFile").click());
  $("#charImportFile").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    importCharacterText(await file.text());
    e.target.value = "";
  });
  $("#shareReplay").addEventListener("click", shareReplay);
  $("#cfgSave").addEventListener("click", saveSettingsFromForm);
  $("#simpleSwitch").addEventListener("click", () => {
    settings.simple = !settings.simple;
    saveSettings();
    fillSettings();
    applySimpleMode();
    toast(settings.simple ? t("已开启简单模式") : t("已退出简单模式"));
  });
  $("#shareCard").addEventListener("click", shareCard);
  $("#mcpAdd").addEventListener("click", async () => {
    const name = $("#mcpName").value.trim();
    const command = $("#mcpCommand").value.trim();
    const argsRaw = $("#mcpArgs").value.trim();
    const args = argsRaw ? argsRaw.split(/\s+/) : [];
    if (!command) {
      toast(t("请先填写启动命令"));
      return;
    }
    mcpServers.push({ id: uid(), name: name || command, command, args, enabled: true });
    await saveMcp();
    renderMcp();
    $("#mcpName").value = "";
    $("#mcpCommand").value = "";
    $("#mcpArgs").value = "";
    toast(t("已添加 MCP 服务器"));
  });
  $("#mcpDemo").addEventListener("click", () => {
    $("#mcpName").value = "demo";
    $("#mcpCommand").value = "node";
    $("#mcpArgs").value = "mcp/demo-server.mjs";
  });
  $("#pcGateway").addEventListener("change", saveSettingsFromForm);
  $("#pcToken").addEventListener("change", saveSettingsFromForm);

  $("#clearChat").addEventListener("click", () => {
    chat.length = 0;
    activeSessionRecord().title = t("新对话");
    saveChat();
    renderChat();
    toast(t("本机对话已清空"));
  });

  $("#clearRemote").addEventListener("click", async () => {
    try {
      const res = await fetch(gatewayUrl("/api/session"), { method: "DELETE", headers: gatewayHeaders() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      remote = [];
      remoteIds = new Map();
      remoteTemp = null;
      renderRemote();
      toast(t("电脑共享会话已清空"));
    } catch (error) {
      toast(t("清空失败：{0}", error.message));
    }
  });
}

let installPrompt = null;

function initInstall() {
  const btn = $("#installBtn");
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installPrompt = e;
  });
  btn.addEventListener("click", async () => {
    if (installPrompt) {
      try {
        await installPrompt.prompt();
        await installPrompt.userChoice.catch(() => {});
        installPrompt = null;
        toast(t("安装提示已弹出"));
        return;
      } catch {
        installPrompt = null;
      }
    }
    toast(t("当前浏览器不支持自动安装，请在浏览器菜单里选择「添加到主屏幕」。"));
  });
}

function applyPairLink() {
  const params = new URLSearchParams(location.search);
  const token = params.get("token");
  const gateway = params.get("gateway");
  if (!token && !gateway) return;
  if (token) settings.token = token;
  if (gateway) settings.gateway = gateway.replace(/\/+$/, "");
  saveSettings();
  if (history.replaceState) history.replaceState(null, "", location.pathname + location.hash);
}

async function initPairQr() {
  const box = $("#pairQrBox");
  if (!box) return;
  try {
    const res = await fetch("/api/pair");
    if (!res.ok) return;
    const info = await res.json();
    if (!info.lan || !info.urls || !info.urls.length) return;
    box.classList.remove("hidden");
  } catch {
    return;
  }
  const show = $("#pairQrShow");
  if (show) {
    show.addEventListener("click", () => {
      const stage = $("#pairQrStage");
      if (!stage.classList.contains("hidden")) {
        stage.classList.add("hidden");
        return;
      }
      $("#pairQrImg").src = `/api/pair/qr.svg?t=${Date.now()}`;
      stage.classList.remove("hidden");
    });
    const usbBtn = $("#pairUsbShow");
    if (usbBtn) {
      usbBtn.addEventListener("click", () => {
        $("#pairUsbImg").src = `/api/pair/qr.svg?usb=1&t=${Date.now()}`;
        $("#pairUsbImg").classList.remove("hidden");
        $("#pairUsbHint").classList.remove("hidden");
      });
    }
  }
}

/* ───────────── 定时任务 ───────────── */

function renderTasks(list) {
  const box = $("#taskList");
  if (!box) return;
  if (!Array.isArray(list) || !list.length) {
    box.innerHTML = `<div class="muted small">${escapeHtml(t("暂无定时任务"))}</div>`;
    return;
  }
  box.innerHTML = "";
  for (const task of list) {
    const row = document.createElement("div");
    row.className = "task-item";
    const info = document.createElement("span");
    const status = task.lastStatus ? ` · ${task.lastStatus}` : "";
    info.textContent = `${task.name} · ${task.when} · ${task.action}${task.value ? ` ${task.value}` : ""}${status}`;
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn danger";
    del.textContent = t("删除");
    del.addEventListener("click", async () => {
      await fetch(gatewayUrl(`/api/tasks/${encodeURIComponent(task.id)}`), { method: "DELETE", headers: gatewayHeaders() });
      loadTasks();
    });
    row.appendChild(info);
    row.appendChild(del);
    box.appendChild(row);
  }
}

async function loadTasks() {
  try {
    const res = await fetch(gatewayUrl("/api/tasks"), { headers: gatewayHeaders() });
    if (!res.ok) return;
    const data = await res.json();
    renderTasks(data.tasks || []);
  } catch {
    // offline or unauthorized; keep the empty state
  }
}

function initTasks() {
  const card = $("#tasksCard");
  if (!card) return;
  loadTasks();
  $("#taskAdd")?.addEventListener("click", async () => {
    const name = $("#taskName").value.trim() || "未命名任务";
    const when = $("#taskWhen").value.trim();
    const action = $("#taskAction").value;
    const value = $("#taskValue").value.trim();
    if (!when) return;
    try {
      const res = await fetch(gatewayUrl("/api/tasks"), {
        method: "POST",
        headers: gatewayHeaders(),
        body: JSON.stringify({ name, when, action, value }),
      });
      if (!res.ok) {
        const info = await res.json().catch(() => ({}));
        toast(info.error || "保存失败");
        return;
      }
      $("#taskName").value = "";
      $("#taskWhen").value = "";
      $("#taskValue").value = "";
      loadTasks();
    } catch (error) {
      toast(`保存失败：${error.message}`);
    }
  });
}

/* ───────────── Android 手机操控 ───────────── */

function phoneBridge() {
  return window.ParticleAndroid && window.ParticleAndroid.readScreenJson ? window.ParticleAndroid : null;
}

function phoneLog(text) {
  const box = $("#a11yLog");
  if (!box) return;
  const line = document.createElement("div");
  line.textContent = text;
  box.appendChild(line);
  box.scrollTop = box.scrollHeight;
}

function phoneStatus() {
  const status = $("#a11yStatus");
  const bridge = phoneBridge();
  if (!status || !bridge) return false;
  const on = Boolean(bridge.accessibilityEnabled());
  status.textContent = t(on ? "无障碍已开启" : "无障碍未开启：点上面的按钮，在系统设置里打开 Particle-1 Pocket 的无障碍服务。");
  return on;
}

function renderPhoneScreen() {
  const box = $("#a11yScreen");
  const bridge = phoneBridge();
  if (!box || !bridge) return;
  let data;
  try {
    data = JSON.parse(bridge.readScreenJson());
  } catch {
    data = { nodes: [] };
  }
  box.innerHTML = "";
  const nodes = Array.isArray(data.nodes) ? data.nodes : [];
  if (!nodes.length) {
    const empty = document.createElement("div");
    empty.className = "muted small";
    empty.textContent = t("无障碍未开启：点上面的按钮，在系统设置里打开 Particle-1 Pocket 的无障碍服务。");
    box.appendChild(empty);
    return;
  }
  const head = document.createElement("div");
  head.className = "muted small";
  head.textContent = `${data.pkg || ""} · ${nodes.length}`;
  box.appendChild(head);
  for (const n of nodes) {
    const label = n.t || n.d || (n.cls ? n.cls.split(".").pop() : "");
    if (!label) continue;
    const row = document.createElement("button");
    row.type = "button";
    row.className = "a11y-node";
    row.textContent = `${n.c ? "▸ " : "· "}${label}`;
    row.addEventListener("click", () => {
      let ok = false;
      if (n.t || n.d) ok = bridge.tapText(n.t || n.d);
      if (!ok && Array.isArray(n.b)) ok = bridge.tapAt((n.b[0] + n.b[2]) / 2, (n.b[1] + n.b[3]) / 2);
      phoneLog(ok ? `点击：${label}` : `点击失败：${label}`);
    });
    box.appendChild(row);
  }
}

function phoneScreenText(screen) {
  const lines = (screen.nodes || [])
    .map((n, i) => {
      const flags = `${n.c ? " 可点击" : ""}${n.e ? " 可输入" : ""}${n.f ? " 已聚焦" : ""}`;
      return `${i}. ${n.t || n.d || "（无文字）"}${flags} 位置:${Array.isArray(n.b) ? n.b.join(",") : ""}`;
    })
    .join("\n");
  return `当前应用：${screen.pkg || "未知"}\n屏幕元素：\n${lines.slice(0, 4000)}`;
}

function parsePhoneAction(text) {
  const match = String(text).match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const obj = JSON.parse(match[0]);
    return obj && typeof obj.action === "string" ? obj : null;
  } catch {
    return null;
  }
}

async function runPhoneGoal(goal) {
  const bridge = phoneBridge();
  if (!bridge) return;
  if (settings.mode !== "openai") {
    phoneLog(t("演示模式无法操作手机：请先在模型频道接入真实模型。"));
    return;
  }
  const btn = $("#a11yRun");
  if (btn) btn.disabled = true;
  phoneLog(`目标：${goal}`);
  try {
    for (let step = 0; step < 8; step++) {
      let screen;
      try {
        screen = JSON.parse(bridge.readScreenJson());
      } catch {
        screen = { nodes: [] };
      }
      const res = await fetch("/api/phone/step", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          goal,
          screen: phoneScreenText(screen),
          channel: { mode: settings.mode, baseUrl: settings.baseUrl, model: settings.model, apiKey: settings.apiKey },
        }),
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      let text = "";
      for await (const ev of readSse(res)) {
        if (ev.delta) text += ev.delta;
        else if (ev.error) throw new Error(ev.error);
      }
      const action = parsePhoneAction(text);
      if (!action) {
        phoneLog(`模型回复无法解析：${text.slice(0, 120)}`);
        break;
      }
      if (action.action === "done") {
        phoneLog(action.summary || "完成");
        break;
      }
      phoneLog(`步骤 ${step + 1}：${action.action}${action.text ? ` ${action.text}` : ""}${action.name ? ` ${action.name}` : ""}`);
      let ok = false;
      if (action.action === "tap_text") ok = bridge.tapText(String(action.text || ""));
      else if (action.action === "tap") ok = bridge.tapAt(Number(action.x || 0), Number(action.y || 0));
      else if (action.action === "input") ok = bridge.setText(String(action.text || ""));
      else if (action.action === "back" || action.action === "home" || action.action === "recents") ok = bridge.globalAction(action.action);
      else if (action.action === "swipe") ok = bridge.swipe(Number(action.x1), Number(action.y1), Number(action.x2), Number(action.y2), 300);
      else if (action.action === "open_app") ok = bridge.openApp(String(action.name || ""));
      phoneLog(ok ? "✓ 已执行" : "✗ 执行失败（可能未找到元素）");
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
  } catch (error) {
    phoneLog(`失败：${error.message}`);
  } finally {
    if (btn) btn.disabled = false;
    phoneStatus();
  }
}

let phoneAgentStarted = false;

async function execPhoneCommand(cmd) {
  const bridge = phoneBridge();
  if (!bridge) return { ok: false, result: "不在 Android App 中" };
  const needsAccessibility = !["open_settings", "open_app", "clipboard_get", "clipboard_set"].includes(cmd.action);
  if (needsAccessibility && !bridge.accessibilityEnabled()) return { ok: false, result: "无障碍服务未开启" };
  try {
    switch (cmd.action) {
      case "read_screen": {
        const raw = bridge.readScreenJson();
        try {
          const parsed = JSON.parse(raw);
          if (!parsed.nodes || !parsed.nodes.length) {
            if (bridge.ocrScreen) {
              const ocrRaw = bridge.ocrScreen();
              const ocrParsed = JSON.parse(ocrRaw);
              if (ocrParsed.nodes && ocrParsed.nodes.length) return { ok: true, result: ocrRaw };
            }
          }
        } catch {}
        return { ok: true, result: raw };
      }
      case "ocr_screen":
        if (!bridge.ocrScreen) return { ok: false, result: "此版本 App 不支持屏幕 OCR" };
        return { ok: true, result: bridge.ocrScreen() };
      case "tap_text":
        return { ok: Boolean(bridge.tapText(String(cmd.text || ""))), result: "tap_text" };
      case "tap":
        return { ok: Boolean(bridge.tapAt(Number(cmd.x), Number(cmd.y))), result: "tap" };
      case "input":
        return { ok: Boolean(bridge.setText(String(cmd.text || ""))), result: "input" };
      case "back":
      case "home":
      case "recents":
        return { ok: Boolean(bridge.globalAction(cmd.action)), result: cmd.action };
      case "swipe":
        return { ok: Boolean(bridge.swipe(Number(cmd.x1), Number(cmd.y1), Number(cmd.x2), Number(cmd.y2), 300)), result: "swipe" };
      case "open_app":
        return { ok: Boolean(bridge.openApp(String(cmd.name || ""))), result: "open_app" };
      case "open_settings": {
        const ok = bridge.openSystemSettings ? Boolean(bridge.openSystemSettings(String(cmd.page || "settings"))) : false;
        return { ok, result: "open_settings" };
      }
      case "scan_storage":
      case "storage_overview":
        return { ok: true, result: bridge.scanStorage ? bridge.scanStorage() : "此版本 App 不支持扫描存储" };
      case "delete_files": {
        if (!bridge.deleteFiles) return { ok: false, result: "此版本 App 不支持删除文件" };
        const raw = bridge.deleteFiles(JSON.stringify(Array.isArray(cmd.paths) ? cmd.paths : []));
        let list = [];
        try { list = JSON.parse(raw); } catch {}
        const deleted = list.filter((x) => x.ok).length;
        return { ok: deleted > 0, result: { deleted, total: list.length, items: list } };
      }
      case "open_files_access":
        if (!bridge.openAllFilesAccessSettings) return { ok: false, result: "此版本 App 不支持" };
        bridge.openAllFilesAccessSettings();
        return { ok: true, result: "open_files_access" };
      case "clipboard_get":
        return { ok: true, result: bridge.getClipboard ? bridge.getClipboard() : "" };
      case "clipboard_set":
        if (!bridge.setClipboard) return { ok: false, result: "此版本 App 不支持" };
        bridge.setClipboard(String(cmd.text || ""));
        return { ok: true, result: "clipboard_set" };
      default:
        return { ok: false, result: "未知动作" };
    }
  } catch (error) {
    return { ok: false, result: String(error?.message || error) };
  }
}

async function phoneAgentPoll() {
  const bridge = phoneBridge();
  if (!bridge) return;
  if (bridge.setAgentConfig) bridge.setAgentConfig(gatewayBase(), settings.token || "");
  if (bridge.backgroundAgentRunning && bridge.backgroundAgentRunning()) return;
  if (document.hidden) return;
  try {
    const res = await fetch(gatewayUrl("/api/phone/poll"), {
      method: "POST",
      headers: gatewayHeaders(),
      body: JSON.stringify({ accessibility: bridge.accessibilityEnabled(), platform: "android" }),
    });
    if (!res.ok) return;
    const data = await res.json();
    const cmd = data.command;
    if (!cmd) return;
    const outcome = await execPhoneCommand(cmd);
    await fetch(gatewayUrl("/api/phone/result"), {
      method: "POST",
      headers: gatewayHeaders(),
      body: JSON.stringify({ id: cmd.id, ...outcome }),
    });
  } catch {
    // ignore transient network errors; loop keeps polling
  }
}

function initPhoneAgent() {
  if (phoneAgentStarted || !phoneBridge()) return;
  phoneAgentStarted = true;
  const loop = async () => {
    await phoneAgentPoll();
    setTimeout(loop, 1500);
  };
  loop();
}

function initAndroidCtl() {
  const card = $("#androidCtlCard");
  const bridge = phoneBridge();
  if (!card || !bridge) return;
  card.classList.remove("hidden");
  phoneStatus();
  window.addEventListener("focus", () => phoneStatus());
  window.__pocketOpenPhone = () => {
    switchTab("settings");
    const target = $("#androidCtlCard");
    if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  const bubbleSwitch = $("#a11yBubble");
  if (bubbleSwitch) {
    const syncBubble = () => {
      const on = Boolean(bridge.bubbleEnabled && bridge.bubbleEnabled());
      bubbleSwitch.classList.toggle("on", on);
      bubbleSwitch.setAttribute("aria-checked", String(on));
    };
    syncBubble();
    bubbleSwitch.addEventListener("click", () => {
      const next = !bubbleSwitch.classList.contains("on");
      if (next && !bridge.accessibilityEnabled()) {
        phoneLog(t("无障碍未开启：点上面的按钮，在系统设置里打开 Particle-1 Pocket 的无障碍服务。"));
        return;
      }
      bubbleSwitch.classList.toggle("on", next);
      bubbleSwitch.setAttribute("aria-checked", String(next));
      if (bridge.setBubbleEnabled) bridge.setBubbleEnabled(next);
      phoneLog(next ? "悬浮球已开启：在其他 App 中点 P1 悬浮球即可回到手机操控。" : "悬浮球已关闭");
    });
  }
  $("#a11yEnable")?.addEventListener("click", () => bridge.openAccessibilitySettings());
  $("#a11yRead")?.addEventListener("click", () => {
    phoneStatus();
    renderPhoneScreen();
  });
  $("#a11yFiles")?.addEventListener("click", () => {
    if (bridge.openAllFilesAccessSettings) bridge.openAllFilesAccessSettings();
  });
  $("#a11yScan")?.addEventListener("click", () => {
    if (!bridge.scanStorage) return;
    let data;
    try { data = JSON.parse(bridge.scanStorage()); } catch { data = {}; }
    if (!data.ok) {
      phoneLog("扫描失败");
      return;
    }
    if (data.needPermission) {
      phoneLog(t("未授予「所有文件访问权限」：先点「文件访问权限」开启。"));
      return;
    }
    const gb = (n) => `${(Number(n || 0) / 1073741824).toFixed(1)} GB`;
    phoneLog(`已扫描 ${data.fileCount || 0} 个文件，共 ${gb(data.scannedBytes)}，剩余空间 ${gb(data.freeBytes)}`);
    for (const f of (data.files || []).slice(0, 12)) {
      phoneLog(`${(Number(f.size) / 1048576).toFixed(1)} MB  ${f.path}`);
    }
  });
  $("#a11yBack")?.addEventListener("click", () => bridge.globalAction("back"));
  $("#a11yHome")?.addEventListener("click", () => bridge.globalAction("home"));
  $("#a11yRecents")?.addEventListener("click", () => bridge.globalAction("recents"));
  $("#a11ySendText")?.addEventListener("click", () => {
    const input = $("#a11yText");
    const value = input.value;
    if (!value) return;
    const ok = bridge.setText(value);
    phoneLog(ok ? `已输入：${value}` : "没有找到可输入的输入框");
    if (ok) input.value = "";
  });
  $("#a11yRun")?.addEventListener("click", () => {
    const input = $("#a11yGoal");
    const goal = input.value.trim();
    if (goal) runPhoneGoal(goal);
  });
}

function boot() {
  applyPairLink();
  applyTheme();
  applyI18n();
  fillSettings();
  renderChat();
  bind();
  applySimpleMode();
  initInstall();
  initOfflineBar();
  initPairQr();
  initAndroidCtl();
  initPhoneAgent();
  initTasks();
  loadHiveState();
  loadMcp();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  fetch("/api/health")
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((info) => {
      if (info.mode && settings.mode !== "openai") {
        // 保留用户本机设置；网关模式仅作提示
      }
      if (settings.gateway === "" && location.protocol.startsWith("http") && !location.port.startsWith("41")) {
        // 通过别的地址打开时无需改动
      }
    })
    .catch(() => {});

  if (settings.gateway || settings.token) connectRemote(true);

  if (window.matchMedia) {
    window.matchMedia("(prefers-color-scheme: light)").addEventListener?.("change", () => {
      if (settings.theme === "system") applyTheme();
    });
  }

  const initialTab = location.hash.replace("#", "");
  if (["chat", "hive", "companion", "pc", "settings"].includes(initialTab)) switchTab(initialTab);
}

boot();
