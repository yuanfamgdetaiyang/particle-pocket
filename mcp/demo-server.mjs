import readline from "node:readline";

const tools = [
  {
    name: "echo",
    description: "原样返回输入文本",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", description: "要回显的文本" } },
      required: ["text"],
    },
  },
  {
    name: "add",
    description: "计算两个数字之和",
    inputSchema: {
      type: "object",
      properties: {
        a: { type: "number", description: "第一个数字" },
        b: { type: "number", description: "第二个数字" },
      },
      required: ["a", "b"],
    },
  },
  {
    name: "now",
    description: "返回当前时间（ISO 8601）",
    inputSchema: { type: "object", properties: {} },
  },
];

function reply(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}

function replyError(id, code, message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n");
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => {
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
      serverInfo: { name: "particle-demo-mcp", version: "0.1.0" },
    });
  }
  if (msg.method === "tools/list") {
    return reply(msg.id, { tools });
  }
  if (msg.method === "tools/call") {
    const name = msg.params?.name;
    const args = msg.params?.arguments || {};
    if (name === "echo") {
      return reply(msg.id, { content: [{ type: "text", text: String(args.text ?? "") }] });
    }
    if (name === "add") {
      const sum = Number(args.a ?? 0) + Number(args.b ?? 0);
      return reply(msg.id, { content: [{ type: "text", text: String(sum) }] });
    }
    if (name === "now") {
      return reply(msg.id, { content: [{ type: "text", text: new Date().toISOString() }] });
    }
    return replyError(msg.id, -32602, `未知工具：${name}`);
  }
  replyError(msg.id, -32601, `不支持的方法：${msg.method}`);
});
