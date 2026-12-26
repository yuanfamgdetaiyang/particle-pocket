import readline from "node:readline";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const FIXED_DEVICE = arg("--device", "");

function findAdb() {
  const candidates = [];
  if (process.env.ADB_PATH) candidates.push(process.env.ADB_PATH);
  for (const root of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, "D:\\AndroidDev\\sdk"]) {
    if (!root) continue;
    candidates.push(path.join(root, "platform-tools", process.platform === "win32" ? "adb.exe" : "adb"));
  }
  candidates.push("adb");
  for (const candidate of candidates) {
    if (candidate === "adb" || fs.existsSync(candidate)) {
      const probe = spawnSync(candidate, ["version"], { encoding: "utf8" });
      if (probe.status === 0) return candidate;
    }
  }
  return null;
}

const ADB = findAdb();

function listDevices() {
  if (!ADB) throw new Error("找不到 adb，请安装 platform-tools 或设置 ADB_PATH");
  const res = spawnSync(ADB, ["devices"], { encoding: "utf8" });
  return (res.stdout || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /\tdevice$/.test(line))
    .map((line) => line.split("\t")[0]);
}

function adb(commands, timeout = 20000) {
  if (!ADB) throw new Error("找不到 adb，请安装 platform-tools 或设置 ADB_PATH");
  let serial = FIXED_DEVICE;
  if (!serial) {
    const devices = listDevices();
    if (!devices.length) throw new Error("没有检测到已授权的 USB 设备，请检查数据线和「USB 调试」授权");
    serial = devices[0];
  }
  const res = spawnSync(ADB, ["-s", serial, ...commands], { encoding: "utf8", timeout, maxBuffer: 16 * 1024 * 1024 });
  if (res.error) throw res.error;
  const out = res.stdout || "";
  if (res.status !== 0) throw new Error((res.stderr || out || `adb 退出码 ${res.status}`).trim());
  return out;
}

function unescapeXml(text) {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function dumpScreen() {
  adb(["shell", "uiautomator", "dump", "/sdcard/window_dump.xml"], 15000);
  const xml = adb(["shell", "cat", "/sdcard/window_dump.xml"], 15000);
  const nodes = [];
  for (const match of xml.matchAll(/<node\b[^>]*>/g)) {
    const tag = match[0];
    const attr = (name) => {
      const m = tag.match(new RegExp(name + '="([^"]*)"'));
      return m ? unescapeXml(m[1]) : "";
    };
    const text = attr("text");
    const desc = attr("content-desc");
    const clickable = attr("clickable") === "true";
    if (!text && !desc && !clickable) continue;
    const bounds = (attr("bounds").match(/\d+/g) || []).map(Number);
    const cls = attr("class");
    nodes.push({ text, desc, clickable, class: cls, bounds });
    if (nodes.length >= 140) break;
  }
  return nodes;
}

function center(bounds) {
  if (!bounds || bounds.length < 4) return null;
  return { x: Math.round((bounds[0] + bounds[2]) / 2), y: Math.round((bounds[1] + bounds[3]) / 2) };
}

function escapeInput(text) {
  return text.replace(/ /g, "%s").replace(/[^\x21-\x7E]/g, "");
}

const tools = [
  {
    name: "adb_devices",
    description: "列出通过 USB 连接并已授权调试的 Android 设备",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "adb_screen",
    description: "通过 uiautomator 读取当前手机屏幕上的文本节点和可点击元素（含坐标）",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "adb_tap_text",
    description: "点击屏幕上文字或 content-desc 匹配的元素（优先）",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
  },
  {
    name: "adb_tap",
    description: "按屏幕像素坐标点击手机",
    inputSchema: {
      type: "object",
      properties: { x: { type: "number" }, y: { type: "number" } },
      required: ["x", "y"],
    },
  },
  {
    name: "adb_input",
    description: "向当前输入框输入 ASCII 文本（空格自动转义；中文请改用 adb_set_clipboard 或手动输入）",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
  },
  {
    name: "adb_key",
    description: "发送按键：back、home、recents、power、wakeup、enter、delete",
    inputSchema: {
      type: "object",
      properties: { key: { type: "string" } },
      required: ["key"],
    },
  },
  {
    name: "adb_open_app",
    description: "按包名启动手机应用（用 adb_list_packages 查包名）",
    inputSchema: {
      type: "object",
      properties: { package: { type: "string" } },
      required: ["package"],
    },
  },
  {
    name: "adb_list_packages",
    description: "列出手机上已安装的第三方应用包名",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "adb_shell",
    description: "在手机上执行任意 adb shell 命令（例如 df、du、rm、pm clear、dumpsys），请谨慎使用",
    inputSchema: {
      type: "object",
      properties: { command: { type: "string" } },
      required: ["command"],
    },
  },
  {
    name: "adb_screenshot",
    description: "截取手机当前屏幕并保存到电脑，返回图片路径",
    inputSchema: { type: "object", properties: {} },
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
  if (name === "adb_devices") {
    if (!ADB) return textResult("找不到 adb");
    const raw = spawnSync(ADB, ["devices", "-l"], { encoding: "utf8" });
    return textResult((raw.stdout || "").trim() || "没有设备");
  }
  if (name === "adb_screen") {
    const nodes = dumpScreen();
    return textResult(JSON.stringify({ ok: true, count: nodes.length, nodes }, null, 2));
  }
  if (name === "adb_tap_text") {
    const target = String(a.text || "").trim();
    const nodes = dumpScreen();
    let found = nodes.find((n) => n.text === target || n.desc === target);
    if (!found) found = nodes.find((n) => n.text.includes(target) || n.desc.includes(target));
    if (!found) return textResult(`未找到文字：${target}`);
    const c = center(found.bounds);
    if (!c) return textResult("找到元素但没有可点击坐标");
    adb(["shell", "input", "tap", String(c.x), String(c.y)]);
    return textResult(`已点击「${found.text || found.desc}」(${c.x}, ${c.y})`);
  }
  if (name === "adb_tap") {
    adb(["shell", "input", "tap", String(Math.round(Number(a.x))), String(Math.round(Number(a.y)))]);
    return textResult(`已点击 (${Math.round(Number(a.x))}, ${Math.round(Number(a.y))})`);
  }
  if (name === "adb_input") {
    const text = String(a.text || "");
    const escaped = escapeInput(text);
    if (!escaped) return textResult("adb input 仅支持 ASCII 文本");
    adb(["shell", "input", "text", escaped]);
    return textResult(`已输入：${escaped}${escaped !== text ? "（已忽略非 ASCII 字符）" : ""}`);
  }
  if (name === "adb_key") {
    const map = {
      back: "KEYCODE_BACK",
      home: "KEYCODE_HOME",
      recents: "KEYCODE_APP_SWITCH",
      power: "KEYCODE_POWER",
      wakeup: "KEYCODE_WAKEUP",
      enter: "KEYCODE_ENTER",
      delete: "KEYCODE_DEL",
    };
    const code = map[String(a.key || "").toLowerCase()];
    if (!code) return textResult("不支持的按键，可用：back/home/recents/power/wakeup/enter/delete");
    adb(["shell", "input", "keyevent", code]);
    return textResult(`已发送 ${code}`);
  }
  if (name === "adb_open_app") {
    const pkg = String(a.package || "").trim();
    if (!pkg) return textResult("缺少包名");
    adb(["shell", "monkey", "-p", pkg, "-c", "android.intent.category.LAUNCHER", "1"]);
    return textResult(`已尝试启动 ${pkg}`);
  }
  if (name === "adb_list_packages") {
    return textResult(adb(["shell", "pm", "list", "packages", "-3"]).trim());
  }
  if (name === "adb_shell") {
    const out = adb(["shell", String(a.command || "")], 30000);
    return textResult(out.slice(0, 12000) || "（无输出）");
  }
  if (name === "adb_screenshot") {
    if (!ADB) return textResult("找不到 adb");
    const devices = listDevices();
    if (!devices.length) return textResult("没有检测到设备");
    const serial = FIXED_DEVICE || devices[0];
    const out = path.join(os.tmpdir(), `phone-screen-${Date.now()}.png`);
    const res = spawnSync(ADB, ["-s", serial, "exec-out", "screencap", "-p"], { maxBuffer: 32 * 1024 * 1024 });
    if (res.status !== 0 || !res.stdout || !res.stdout.length) return textResult("截图失败");
    fs.writeFileSync(out, res.stdout);
    return textResult(`截图已保存：${out}`);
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
      serverInfo: { name: "particle-adb-mcp", version: "0.1.0" },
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
