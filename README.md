<p align="center">
  <img src="public/icons/particle.svg" width="96" alt="Particle-1">
</p>

<h1 align="center">Particle-1 Pocket</h1>

<p align="center"><b>把 Particle-1 装进口袋。</b><br>
一个可以安装到手机主屏的轻量 PWA 客户端 + 电脑端网关：手机随时和 Particle-1 对话、召唤蜂巢多席位协作、陪桌宠小伙伴发呆，或者远程加入电脑上同一个会话继续干。</p>

<p align="center">
  <a href="https://github.com/yuanfamgdetaiyang/particle-pocket/actions/workflows/ci.yml"><img src="https://github.com/yuanfamgdetaiyang/particle-pocket/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://yuanfamgdetaiyang.github.io/particle-pocket/"><img src="https://img.shields.io/badge/project%20page-live-8b7cff" alt="Project page"></a>
</p>

<p align="center">
  <a href="https://yuanfamgdetaiyang.github.io/particle-pocket/">项目主页</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#它能做什么">它能做什么</a> ·
  <a href="#目录结构">目录结构</a>
</p>

<p align="center">
  <img src="docs/home.png" width="200" alt="首页">
  <img src="docs/chat.png" width="200" alt="对话">
  <img src="docs/hive.png" width="200" alt="蜂巢">
  <img src="docs/companion.png" width="200" alt="伙伴">
  <img src="docs/pc.png" width="200" alt="电脑会话">
</p>

---

## 这是什么

[Particle-1](https://capy.ai) 是 Particle AI 创造的编程助手。Particle-1 Pocket 是一个零依赖（Node 18+，没有 npm 依赖）的小项目，把它做成两种用法的口袋客户端：

- **本机对话**：手机浏览器打开即可聊天，流式输出、代码块、会话记录全部存在本机。
- **遥控电脑**：电脑上跑一个网关，手机通过局域网加入同一份会话；电脑终端用 `pocket.mjs` 一起看、一起说。

```
       手机 PWA ──┐
                  ├─►  server.mjs（网关，共享一份会话）  ──►  模型（OpenAI 兼容 / 演示模式）
   电脑终端 pocket ──┘
```

## 它能做什么

| 模块 | 说明 |
| --- | --- |
| 本机对话 | 流式 SSE 输出、Markdown / 代码块渲染、**中途排队 / 立即插话 / 停止生成**、**语音输入**、**图片附件（最多 3 张，自动压缩为 768px JPEG，支持粘贴图片，OpenAI 模式下按视觉消息发送）**、**每条消息可复制 / 重新生成 / 编辑用户消息**、**导出分享 Markdown**，历史存在浏览器本地 |
| 快捷指令 | 对话页快捷指令条：内置 3 条，也可以在设置里添加、编辑、删除自己的常用指令（名称 + 内容） |
| 阅读体验 | 向上翻阅历史时不会被流式输出强行拉回底部，右下角出现「↓」按钮一键回到底部；`Ctrl/⌘+K` 随时聚焦输入框；本地存储写满时会自动丢弃旧消息图片避免聊天保存失败 |
| 多会话管理 | 顶部「会话记录」按钮：新建、**搜索（标题与消息内容）**、切换、重命名、删除；每个会话自动保存输入框**草稿**；流式回复中禁止切换；标题自动取首条消息，数据存在 `p1.sessions`（自动迁移旧版单会话记录） |
| 朗读回复 | 设置里打开后，回复完成时用浏览器 SpeechSynthesis 按当前界面语言朗读（自动剥离代码块与 Markdown 标记），停止生成会立刻打断朗读 |
| 备份与恢复 | 导出不含 API Key 的全量 JSON 备份（设置 / 会话 / 角色 / 伙伴记忆），可再导入恢复 |
| Agent Hive 蜂巢 | 三个席位（主控 Particle-1 / 编码 Particle-Code / 侦察 Particle-Scout）放到蜂巢地图上：**分工协作**各出所长再由主控收束，或**独立思考**各答各的；每个席位独立流式输出，接模型后真正调用上游；结果可一键「存为对话」变成新的聊天会话继续追问；看板内容保存在本机，刷新后自动恢复 |
| Companion 伙伴 | 全屏星空房间里的桌宠「小粒」：会浮动、眨眼、被摸头会弹跳回应，可以**喂颗糖 / 哄睡（闭眼 + zzz 动画）**，还能**生成一张 Canvas 明信片（PNG）**分享或下载；摸头、喂糖、哄睡次数与最近对话只存在本机 |
| 插件市场 | 5 个可装卸的技能包（代码审查 / 周报助手 / 翻译官 / 费曼老师 / 任务拆解），装上后自动叠加到对话与伙伴的系统提示词，对话页会显示已启用标记 |
| MCP 服务器 | 管理本地 stdio MCP 服务器：增删、测试连接（走 `initialize → notifications/initialized → tools/list`），返回服务器信息和工具列表；**OpenAI 兼容模式下会把已启用服务器的工具自动暴露给模型并执行 tool call 循环**（上限 5 个服务器 / 40 个工具 / 4 轮），调用期间对话气泡下方实时显示 🔧 工具状态；自带一个示例服务器 `mcp/demo-server.mjs`（echo / add / now） |
| Tavern 角色卡 | 兼容 SillyTavern v2 角色卡 JSON：导入 / 导出 / 新建角色，切换后角色设定会作为系统提示词、开场白自动进入对话；角色只存在本机 |
| 分享卡片 | 用 Canvas 生成 720×960 的渐变分享卡片 PNG，优先调用系统分享，不支持就下载 |
| 加密回放 | 对话用 AES-GCM 在浏览器本地加密后上传，链接为 `/replay.html#<id>.<key>`；密钥放在 URL fragment 里不会发给服务器，回放页在浏览器本地解密展示 |
| 简单模式 | 设置里一键隐藏蜂巢和伙伴，只留对话 / 电脑 / 设置 |
| 电脑遥控 | 一台电脑跑网关，手机输地址加入；所有设备的发言按顺序出现在同一份会话里，终端 `pocket.mjs` 也能一起看、一起说 |
| 双频道 | **演示模式**开箱即用（本地脚本回复，界面和流式都是真的）；**OpenAI 兼容**接任意 `/chat/completions` 接口，提供 DeepSeek / OpenAI / OpenRouter / Ollama 一键预填与「测试连接」 |
| 六种语言 | 简体中文 · English · 日本語 · 한국어 · Русский · Español，在设置顶部一键切换，静态界面与动态提示一起翻译 |
| 可安装 PWA | 自带 manifest、192/512 PNG 图标、应用快捷方式（长按图标直达对话 / Hive / 伙伴）与 Service Worker；设置里有「安装到主屏」按钮（支持自动安装时弹出系统提示，否则提示从浏览器菜单添加） |
| 个性化 | 6 种强调色、深色 / 浅色 / 跟随系统主题、系统提示词自定义、Particle 小人头像 |
| 局域网配对 | 默认只监听 `127.0.0.1`；加 `--lan` 才开放局域网，并强制要求配对 token |

## 快速开始

要求：Node.js 18 及以上，无需 `npm install`。

```bash
cd particle-pocket
npm start            # 网关启动在 http://127.0.0.1:4173
```

电脑浏览器打开 <http://127.0.0.1:4173> 就能开始对话。默认是演示模式。

### 接入真正的模型

点右上角模式标签进入设置，把「模型频道」切到 **OpenAI 兼容**，填入：

- Base URL，例如 `https://api.deepseek.com/v1` 或 `https://api.openai.com/v1`
- API Key（只存在这台设备的浏览器 localStorage 里，请求经本地网关转发）
- 模型名，例如 `deepseek-chat`、`gpt-4o-mini`

也可以直接改 `data/config.json`（启动后生成），字段：`mode`、`baseUrl`、`model`、`apiKey`、`system`。

### 手机遥控电脑

```bash
npm run lan          # 监听 0.0.0.0，终端打印局域网地址 + 配对 token
npm run pocket       # 另开一个终端，加入共享会话（可选）
```

手机和电脑在同一 Wi-Fi 下，用手机浏览器打开终端打印的 `http://<局域网 IP>:4173`，在「电脑」页填入地址和 token，点连接。之后任意设备发消息，另一端实时看到，回复也会同步保存。

> `--lan` 会把网关暴露给局域网。只在可信网络里用；token 每次启动随机生成，也可以 `--token 你的口令` 固定。

### Android 安装包（APK）

[Releases](https://github.com/yuanfamgdetaiyang/particle-pocket/releases) 提供 `particle-pocket-0.23.0.apk`（约 45 MB，含离线 OCR 模型）。安装后首次打开会先要求填写电脑网关地址（例如 `http://192.168.1.10:4173`），进入后再在「电脑」页填入同一个 token；之后每次打开会直接进入。语音输入会请求麦克风权限。

**扫码直连**：电脑端用 `npm run lan` 启动网关后，在本机浏览器打开 <http://127.0.0.1:4173> →「电脑」页 →「显示配对二维码」，手机 App 首页点「扫码连接」对准屏幕上的二维码，就会自动填入局域网地址和 token 并直接连上，不需要手动输入。

**屏幕 OCR 兜底**：无障碍树为空或拿不到文字时，可调用 `ocr_screen` 动作（Android 11+）：先对当前屏幕截图，再用本地 ML Kit 中文模型识别文字与坐标，结果形状与 `read_screen` 相同；`read_screen` 在节点为空时也会自动降级到 OCR。MCP 工具为 `phone_ocr_screen`。截图和识别都在本机完成，不上传图片。

**USB 连接**：手机用数据线连电脑并开启「USB 调试」后，运行 `npm run usb`（内部执行 `adb reverse tcp:4173 tcp:4173`，adb 会从 `ADB_PATH`、`ANDROID_HOME` 或常见路径查找）。手机和电脑之间走 USB 隧道，不依赖 Wi-Fi；在「显示配对二维码」里点「USB 连接二维码」，手机 App 扫码即可。另提供 `mcp/adb-server.mjs`，把 USB 调试能力暴露成 MCP 工具：`adb_devices`、`adb_screen`、`adb_tap_text`、`adb_tap`、`adb_input`、`adb_key`、`adb_open_app`、`adb_list_packages`、`adb_shell`、`adb_screenshot`——电脑上的 agent 可以通过 USB 直接读取手机屏幕、点击和清理文件，不依赖手机端 App 的无障碍服务。

**手机操控**：APK 的「设置」页会多出一张「手机操控」卡片。点「开启无障碍权限」跳到系统设置启用 Particle-1 Pocket 的无障碍服务后，可以读取当前屏幕、点按屏幕上的可见元素、向输入框写入文字、返回/主页/最近任务。接入真实模型后，在输入框说一句目标（例如「打开设置并把深色模式打开」），Particle-1 会读取当前屏幕并一步步执行，最多 8 步；演示模式只支持手动操作。无障碍权限只在本机使用，所有操作都由你主动发起。

**手机文件扫描**：APK「设置 → 手机操控」里新增「文件访问权限」和「扫描存储」。授予系统的「所有文件访问权限」后，App 会扫描共享存储，返回总空间/剩余空间、按图片/视频/音频/文档/APK/压缩包分类的占用，以及最大的 80 个文件列表；电脑端的 MCP 工具也提供 `phone_scan_storage`、`phone_delete_files`（删除前务必让用户确认路径）和 `phone_open_files_access`。扫描在手机上本地完成，不上传文件内容。

**定时任务**：设置页新增「定时任务」卡片：填写名称、计划（`daily@08:00` 或 `every@30m`）、动作（`open_app` / `open_settings` / `scan_storage` / `read_screen` / `tap_text` / `back` / `home` / `prompt`）和参数，保存到 `data/tasks.json`。网关每 15 秒检查一次；手机动作会下发到手机（要求手机在线），`prompt` 会把提示词发给当前模型并把回复写入共享会话。接口：`GET/POST /api/tasks`、`POST /api/tasks/:id/run`、`DELETE /api/tasks/:id`。

**悬浮球与剪贴板**：手机操控卡片新增「悬浮球快捷入口」开关。开启后无障碍服务会在其他 App 上方显示可拖动的 P1 悬浮球（用 `TYPE_ACCESSIBILITY_OVERLAY`，不需要额外悬浮窗权限），点一下直接回到手机操控页面。另支持剪贴板动作 `clipboard_get` / `clipboard_set`，MCP 对应 `phone_clipboard_get` / `phone_clipboard_set`。

**后台待命**：无障碍服务连接后，指令轮询改由 Android 原生线程执行（`PocketAccessibilityService` 直接请求 `/api/phone/poll` 并回传 `/api/phone/result`），不再依赖 WebView 的 JS 定时器；只要无障碍服务开着，App 切到后台、你在用别的应用时，电脑端仍然可以读屏、点击、打开应用和扫描存储。网关地址与 token 在 App 前台时自动同步到原生配置里。

**从电脑上的 Agent 遥控手机**：`mcp/phone-server.mjs` 把手机能力暴露成 MCP 工具（`phone_status`、`phone_read_screen`、`phone_tap_text`、`phone_tap`、`phone_input`、`phone_global`、`phone_swipe`、`phone_open_app`、`phone_open_settings`）。在设置 → MCP 服务器里添加：命令 `node`，参数 `mcp/phone-server.mjs --url http://127.0.0.1:4173 --token <配对 token>`。手机 App 保持在前台并开启无障碍后，电脑上的模型/agent 就能通过 `/api/phone/command` 驱动手机，例如打开系统存储设置、逐项清理缓存，或读取屏幕再决定下一步。网关接口：`/api/phone/poll`（手机拉取指令）、`/api/phone/result`（回传结果）、`/api/phone/command`（电脑下发并等待结果）、`/api/phone/status`。

自己从源码编译（需要 JDK 17、Android SDK 35、Gradle 8.10+）：

```bash
cd android
gradle assembleRelease
# 产物：android/app/build/outputs/apk/release/app-release.apk
```

## 测试

```bash
npm test   # 冒烟测试 + 六语言文案覆盖检查
```

- `tests/smoke.mjs`：启动临时网关，检查 health / 静态页 / 蜂巢 / 流式对话 / 共享会话 / MCP 连接与工具调用（用本地 mock 上游）/ 加密回放。
- `tests/i18n-coverage.mjs`：校验 `index.html` 中所有 `data-i18n*` 文案在五种非中文语言里都有非空翻译。

CI（`.github/workflows/ci.yml`）会在每次 push 与 pull request 上执行语法检查和 `npm test`。

## Docker

```bash
docker compose up -d --build
docker compose logs -f particle-pocket   # 查看启动日志里的配对 token
```

容器内以 `--lan` 模式运行（监听 `0.0.0.0:4173` 并强制 token），端口映射到宿主机 4173，`./data` 挂载出来保存配置、会话与回放。

## 命令行参数

```text
node server.mjs [--port 4173] [--host 127.0.0.1] [--lan] [--token <口令>]

node pocket.mjs [--url http://127.0.0.1:4173] [--token <口令>]
```

`pocket.mjs` 里输入 `/clear` 清空共享会话，`/quit` 退出。

## 目录结构

```text
particle-pocket/
├─ server.mjs              网关：静态站点、/api/chat、蜂巢、共享会话、MCP 测试与模型转发
├─ pocket.mjs              电脑终端客户端，实时订阅并向共享会话发言
├─ mcp/demo-server.mjs     示例 MCP 服务器（stdio JSON-RPC：echo / add / now）
├─ public/
│  ├─ index.html           应用外壳（对话 / 电脑 / 设置）
│  ├─ styles.css           主题、强调色、移动端布局
│  ├─ app.js               聊天、多会话、流式解析、共享会话、设置持久化
│  ├─ i18n.js              六种语言的界面文案字典
│  ├─ manifest.webmanifest PWA 安装声明
│  ├─ sw.js                Service Worker 缓存
│  ├─ replay.html          加密回放查看页（浏览器本地解密）
│  └─ icons/               应用图标：particle.svg、icon-192.png、icon-512.png
├─ android/                Android WebView 外壳：网关地址设置页、离线重试页、MainActivity
├─ data/                   运行时生成：config.json、session.json、replays.json
└─ package.json
```

## 接口速览

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/api/health` | 网关状态与当前模式 |
| `GET` / `PUT` | `/api/config` | 读取 / 更新电脑端默认频道（Key 不会回传） |
| `POST` | `/api/chat` | 单次对话，SSE 返回 `{delta}` / `{done}` / `{error}` |
| `GET` | `/api/session` | 电脑共享会话全量消息 |
| `POST` | `/api/session/chat` | 向共享会话发言并流式获得回复 |
| `POST` | `/api/session/messages` | 直接追加一条消息（不触发回复） |
| `GET` | `/api/session/events` | SSE 订阅：`message` / `clear` |
| `DELETE` | `/api/session` | 清空共享会话 |
| `GET` | `/api/hive/agents` | 蜂巢席位列表（id、名字、角色、职责） |
| `POST` | `/api/hive/run` | 蜂巢执行任务，SSE 返回 `start` / `agent-start` / `delta` / `agent-done` / `done` / `error`；`mode` 为 `split` 或 `think` |
| `GET` / `PUT` | `/api/mcp` | 读取 / 保存本地 MCP 服务器配置（存在 `data/config.json`） |
| `POST` | `/api/mcp/test` | 启动一个 stdio MCP 服务器并返回 `initialize` 与 `tools/list` 结果 |
| `POST` | `/api/replay` | 上传加密后的回放密文 `{ iv, ciphertext }`，返回回放 id（最多保留最近 80 份） |
| `GET` | `/api/replay/<id>` | 读取回放密文（供 `replay.html` 本地解密） |

开启 `--lan` 后，所有 `/api/*` 请求都需要 `Authorization: Bearer <token>` 或 `?token=<token>`。

## 还没做的部分

以下内容在这台机器上没法直接落地，所以先如实说明：

- **iOS 原生包**：Android 已有 APK 外壳（`android/`）；iOS 侧目前仍只能用 Safari 添加到主屏的 PWA。
- **Live2D 与好友 Porch**：桌宠目前是 CSS/SVG 动画的「小粒」；Live2D 模型与跨设备明信片交换需要外部素材和账号体系。
- 模型输出（演示模式）仍是中文脚本回复；界面文案本身已支持六种语言。

## 说明

- 本项目是独立实现的口袋客户端，与第三方项目无关联。
- API Key 只保存在你的浏览器本地；网关转发后即丢弃，不会写入 `data/`。
- MCP 测试会在本机拉起你填写的命令（8 秒超时后自动结束），只填你信任的服务器；示例服务器在 `mcp/demo-server.mjs`，可在设置里点「填入示例」后添加并测试。
- 加密回放：服务器只保存密文，解密用的密钥只在链接 `#` 之后，请把完整链接发给对方；拿到链接的人就能解密，回放内容会保留在 `data/replays.json` 里直到被新回放挤出或手动删除。
- 演示模式的回复来自本地脚本，不代表真实模型能力；接上模型频道后才走你的接口。
