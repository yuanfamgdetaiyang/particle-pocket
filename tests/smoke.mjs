import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.SMOKE_PORT || 4199);
const base = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const child = spawn(process.execPath, ["server.mjs", "--port", String(PORT)], {
  cwd: root,
  stdio: ["ignore", "ignore", "inherit"],
});

let failures = 0;
function check(name, ok, detail = "") {
  if (ok) console.log(`✓ ${name}`);
  else {
    failures += 1;
    console.log(`✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function waitForHealth() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // 还没起来
    }
    await sleep(150);
  }
  throw new Error("server did not start");
}

async function readSse(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const events = [];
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
        events.push(JSON.parse(line.slice(5).trim()));
      } catch {
        // 忽略非 JSON 帧
      }
    }
  }
  return events;
}

try {
  const health = await waitForHealth();
  check("health endpoint", health.ok === true && health.name === "particle-pocket");

  const page = await fetch(`${base}/`);
  const html = await page.text();
  check("static index served", page.ok && html.includes("Particle-1"));

  const agents = await (await fetch(`${base}/api/hive/agents`)).json();
  check("hive agents", Array.isArray(agents.agents) && agents.agents.length === 3);

  const chatRes = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "你是谁" }], channel: { mode: "demo" } }),
  });
  const chatEvents = await readSse(chatRes);
  const chatText = chatEvents.map((e) => e.delta || "").join("");
  check("chat SSE stream", chatText.includes("Particle-1"), chatText.slice(0, 60));

  const sessionRes = await fetch(`${base}/api/session/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello from smoke test" }),
  });
  const sessionEvents = await readSse(sessionRes);
  check("shared session chat", sessionEvents.some((e) => e.done));
  const session = await (await fetch(`${base}/api/session`)).json();
  check("shared session persisted", session.messages.length >= 2);
  await fetch(`${base}/api/session`, { method: "DELETE" });

  const sessionAfterClear = await (await fetch(`${base}/api/session`)).json();
  check("shared session cleared", sessionAfterClear.messages.length === 0);

  const mcpTest = await (
    await fetch(`${base}/api/mcp/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ server: { command: "node", args: ["mcp/demo-server.mjs"] } }),
    })
  ).json();
  check("mcp test", mcpTest.ok === true && mcpTest.tools?.length === 3, JSON.stringify(mcpTest).slice(0, 80));

  const replayPost = await (
    await fetch(`${base}/api/replay`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ iv: "AAAA", ciphertext: "BBBB" }),
    })
  ).json();
  const replayGet = await (await fetch(`${base}/api/replay/${replayPost.id}`)).json();
  check("encrypted replay roundtrip", replayPost.id && replayGet.ciphertext === "BBBB");

  const notFound = await fetch(`${base}/api/does-not-exist`);
  check("unknown api is 404", notFound.status === 404);
} catch (error) {
  failures += 1;
  console.error("smoke test crashed:", error);
} finally {
  child.kill();
}

console.log(failures ? `\n${failures} check(s) failed` : "\nall smoke checks passed");
process.exit(failures ? 1 : 0);
