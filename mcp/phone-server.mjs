import readline from "node:readline";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const BASE = (arg("--url", process.env.POCKET_URL || "http://127.0.0.1:4173")).replace(/\/+$/, "");
const TOKEN = arg("--token", process.env.POCKET_TOKEN || "");

function withToken(path) {
  if (!TOKEN) return BASE + path;
  return `${BASE}${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(TOKEN)}`;
}

async function api(path, method = "GET", body) {
  const res = await fetch(withToken(path), {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function phone(action, params = {}) {
  const timeoutMs = Number(params.timeoutMs) || 20000;
  const data = await api("/api/phone/command", "POST", { action, ...params, timeoutMs });
  return data;
}

const tools = [
  {
    name: "phone_status",
    description: "查看手机 App 是否在线、是否开启无障碍、队列长度",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "phone_read_screen",
    description: "读取手机当前屏幕上的可交互元素（文本、可点击、可输入、坐标）",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "phone_tap_text",
    description: "点击手机屏幕上文字或无障碍描述匹配的可见元素（优先使用）",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", description: "要点击的文字" } },
      required: ["text"],
    },
  },
  {
    name: "phone_tap",
    description: "按屏幕像素坐标点击手机（x、y 为屏幕绝对坐标）",
    inputSchema: {
      type: "object",
      properties: { x: { type: "number" }, y: { type: "number" } },
      required: ["x", "y"],
    },
  },
  {
    name: "phone_input",
    description: "向手机上当前聚焦的输入框写入文字",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", description: "要输入的文字" } },
      required: ["text"],
    },
  },
  {
    name: "phone_global",
    description: "执行手机全局动作：back（返回）、home（主页）、recents（最近任务）",
    inputSchema: {
      type: "object",
      properties: { action: { type: "string", enum: ["back", "home", "recents"] } },
      required: ["action"],
    },
  },
  {
    name: "phone_swipe",
    description: "在手机上从 (x1, y1) 滑动到 (x2, y2)",
    inputSchema: {
      type: "object",
      properties: { x1: { type: "number" }, y1: { type: "number" }, x2: { type: "number" }, y2: { type: "number" } },
      required: ["x1", "y1", "x2", "y2"],
    },
  },
  {
    name: "phone_open_app",
    description: "按应用名或包名打开手机上的一个应用，例如「设置」「微信」",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "应用名称或包名" } },
      required: ["name"],
    },
  },
  {
    name: "phone_open_settings",
    description: "打开手机系统设置页面：settings、storage、apps、battery、display、sound、wifi、accessibility",
    inputSchema: {
      type: "object",
      properties: { page: { type: "string", description: "设置页面标识" } },
      required: ["page"],
    },
  },
  {
    name: "phone_scan_storage",
    description: "扫描手机共享存储：返回总空间/剩余空间、分类占用、以及最大的文件列表（需要「所有文件访问权限」）",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "phone_delete_files",
    description: "删除手机共享存储中的指定文件（不可恢复，先跟用户确认路径再调用）",
    inputSchema: {
      type: "object",
      properties: {
        paths: { type: "array", items: { type: "string" }, description: "要删除的文件绝对路径列表" },
      },
      required: ["paths"],
    },
  },
  {
    name: "phone_open_files_access",
    description: "打开系统的「所有文件访问权限」设置页，让用户授权本 App 读取手机文件",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "phone_ocr_screen",
    description: "用屏幕截图 + 本地 OCR 识别当前手机屏幕文字和坐标（无障碍节点为空时兜底，需要 Android 11+）",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "phone_clipboard_get",
    description: "读取手机当前剪贴板内容",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "phone_clipboard_set",
    description: "把文本写入手机剪贴板（可配合输入框长按粘贴中文）",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
  },
];

function reply(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}

function replyError(id, code, message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n");
}

function textResult(text) {
  return { content: [{ type: "text", text: String(text) }] };
}

async function callTool(name, a) {
  if (name === "phone_status") return textResult(JSON.stringify(await api("/api/phone/status"), null, 2));
  if (name === "phone_read_screen") {
    const out = await phone("read_screen");
    const result = out.result;
    if (typeof result === "string" && result.trim().startsWith("{")) {
      try {
        return textResult(JSON.stringify(JSON.parse(result), null, 2));
      } catch {
        return textResult(result);
      }
    }
    return textResult(result);
  }
  if (name === "phone_tap_text") return textResult((await phone("tap_text", { text: String(a.text || "") })).ok ? "已点击" : "未找到可点击元素");
  if (name === "phone_tap") return textResult((await phone("tap", { x: Number(a.x), y: Number(a.y) })).ok ? "已点击" : "点击失败");
  if (name === "phone_input") return textResult((await phone("input", { text: String(a.text || "") })).ok ? "已输入" : "未找到输入框");
  if (name === "phone_global") {
    const action = ["back", "home", "recents"].includes(String(a.action)) ? String(a.action) : "back";
    return textResult((await phone(action)).ok ? `已执行 ${action}` : "执行失败");
  }
  if (name === "phone_swipe") {
    const ok = (await phone("swipe", { x1: Number(a.x1), y1: Number(a.y1), x2: Number(a.x2), y2: Number(a.y2) })).ok;
    return textResult(ok ? "已滑动" : "滑动失败");
  }
  if (name === "phone_open_app") return textResult((await phone("open_app", { name: String(a.name || "") })).ok ? "已打开应用" : "未找到应用");
  if (name === "phone_open_settings") return textResult((await phone("open_settings", { page: String(a.page || "settings") })).ok ? "已打开设置页面" : "打开失败");
  if (name === "phone_scan_storage") {
    const out = await phone("scan_storage");
    const result = out.result;
    if (typeof result === "string" && result.trim().startsWith("{")) {
      try {
        return textResult(JSON.stringify(JSON.parse(result), null, 2));
      } catch {
        return textResult(result);
      }
    }
    return textResult(result);
  }
  if (name === "phone_delete_files") {
    const paths = Array.isArray(a.paths) ? a.paths.map(String) : [];
    if (!paths.length) return textResult("没有提供要删除的文件路径");
    return textResult(await phone("delete_files", { paths }));
  }
  if (name === "phone_open_files_access") {
    return textResult((await phone("open_files_access")).ok ? "已打开所有文件访问权限设置页" : "打开失败");
  }
  if (name === "phone_ocr_screen") {
    const out = await phone("ocr_screen");
    const result = out.result;
    if (typeof result === "string" && result.trim().startsWith("{")) {
      try {
        return textResult(JSON.stringify(JSON.parse(result), null, 2));
      } catch {
        return textResult(result);
      }
    }
    return textResult(result);
  }
  if (name === "phone_clipboard_get") {
    return textResult(String((await phone("clipboard_get")).result || ""));
  }
  if (name === "phone_clipboard_set") {
    return textResult((await phone("clipboard_set", { text: String(a.text || "") })).ok ? "已写入剪贴板" : "写入失败");
  }
  return null;
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return;
  }
  if (msg.id === undefined) return;
  if (msg.method === "initialize") {
    return reply(msg.id, {
      protocolVersion: "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "particle-phone-mcp", version: "0.1.0" },
    });
  }
  if (msg.method === "tools/list") return reply(msg.id, { tools });
  if (msg.method === "tools/call") {
    try {
      const out = await callTool(msg.params?.name, msg.params?.arguments || {});
      if (out) return reply(msg.id, out);
      return replyError(msg.id, -32602, `未知工具：${msg.params?.name}`);
    } catch (error) {
      return reply(msg.id, { content: [{ type: "text", text: `失败：${error.message}` }], isError: true });
    }
  }
  replyError(msg.id, -32601, `不支持的方法：${msg.method}`);
});
