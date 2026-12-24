import readline from "node:readline";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const GATEWAY = arg("--url", "http://127.0.0.1:4173").replace(/\/+$/, "");
const TOKEN = arg("--token", process.env.PARTICLE_TOKEN || "");

const headers = () => ({
  "content-type": "application/json",
  ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
});
const withToken = (url) => (TOKEN ? `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(TOKEN)}` : url);

const seen = new Set();
let pendingOwn = null;
let streaming = false;

function printMessage(message) {
  if (!message || seen.has(message.id)) return;
  seen.add(message.id);
  const label = message.role === "user" ? "你" : "Particle-1";
  console.log(`\n${label} › ${message.content}\n`);
}

function printEvent(event) {
  if (event.type === "message") {
    if (pendingOwn && event.message.role === "user" && event.message.content === pendingOwn) {
      pendingOwn = null;
      seen.add(event.message.id);
      return;
    }
    if (streaming && event.message.role === "assistant") return;
    printMessage(event.message);
  } else if (event.type === "clear") {
    seen.clear();
    console.log("\n（电脑上的共享会话已清空）\n");
  }
}

async function connectEvents() {
  while (true) {
    try {
      const res = await fetch(withToken(`${GATEWAY}/api/session/events`), { headers: headers() });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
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
            printEvent(JSON.parse(line.slice(5).trim()));
          } catch {
            // 忽略无法解析的帧
          }
        }
      }
    } catch (error) {
      console.error(`\n（与网关的连接中断：${error.message}，3 秒后重连）`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

async function loadSession() {
  const res = await fetch(withToken(`${GATEWAY}/api/session`), { headers: headers() });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  console.log("\n── 与手机共享的 Particle-1 会话 ──");
  if (!data.messages?.length) console.log("（还是空的。直接输入内容就能开始聊。）");
  for (const message of data.messages || []) printMessage(message);
}

async function send(text) {
  pendingOwn = text;
  streaming = true;
  process.stdout.write("\nParticle-1 › ");
  try {
    const res = await fetch(withToken(`${GATEWAY}/api/session/chat`), {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ text }),
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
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
        let event;
        try {
          event = JSON.parse(line.slice(5).trim());
        } catch {
          continue;
        }
        if (event.delta) {
          full += event.delta;
          process.stdout.write(event.delta);
        } else if (event.error) {
          console.log(`\n[出错] ${event.error}`);
        } else if (event.done && event.message) {
          seen.add(event.message.id);
        }
      }
    }
    if (full) console.log("\n");
  } catch (error) {
    console.log(`\n[出错] ${error.message}`);
  } finally {
    streaming = false;
  }
}

console.log(`连接网关：${GATEWAY}`);
try {
  await loadSession();
} catch (error) {
  console.error(`无法连接网关：${error.message}`);
  console.error("请先运行：node server.mjs");
  process.exit(1);
}
connectEvents();

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "你 › " });
rl.prompt();
rl.on("line", async (line) => {
  const text = line.trim();
  if (!text) return rl.prompt();
  if (text === "/quit" || text === "/exit") return rl.close();
  if (text === "/clear") {
    await fetch(withToken(`${GATEWAY}/api/session`), { method: "DELETE", headers: headers() });
    seen.clear();
    return rl.prompt();
  }
  await send(text);
  rl.prompt();
});
rl.on("close", () => process.exit(0));
