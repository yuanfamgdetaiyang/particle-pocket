FROM node:20-alpine

WORKDIR /app

COPY package.json server.mjs pocket.mjs ./
COPY public ./public
COPY mcp ./mcp

ENV PORT=4173
EXPOSE 4173

# --lan 会监听 0.0.0.0 并生成配对 token（在 docker compose logs 里查看）
CMD ["node", "server.mjs", "--lan", "--port", "4173"]
