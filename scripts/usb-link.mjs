import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const PORT = Number(arg("--port", process.env.PORT || 4173));
const chosenDevice = arg("--device", "");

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

const adb = findAdb();
if (!adb) {
  console.error("找不到 adb。请安装 Android platform-tools，或者设置环境变量 ADB_PATH 指向 adb。");
  process.exit(1);
}

spawnSync(adb, ["start-server"], { encoding: "utf8" });
const listed = spawnSync(adb, ["devices"], { encoding: "utf8" });
const devices = (listed.stdout || "")
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => /\tdevice$/.test(line))
  .map((line) => line.split("\t")[0]);

if (!devices.length) {
  console.error("没有检测到已授权的 USB 设备。");
  console.error("1. 用数据线连接手机和电脑");
  console.error("2. 手机「开发者选项」里打开「USB 调试」");
  console.error("3. 手机上弹出「允许 USB 调试吗？」时点允许");
  console.error("4. 重新运行 npm run usb");
  process.exit(1);
}
const serial = chosenDevice || devices[0];
const reverse = spawnSync(adb, ["-s", serial, "reverse", "tcp:" + PORT, "tcp:" + PORT], { encoding: "utf8" });
if (reverse.status !== 0) {
  console.error("adb reverse 失败：", (reverse.stderr || reverse.stdout || "").trim());
  process.exit(1);
}
console.log(`USB 反向端口已建立：手机 127.0.0.1:${PORT} → 电脑 127.0.0.1:${PORT}（设备 ${serial}）`);
console.log("接下来：");
console.log(`1. 电脑浏览器打开 http://127.0.0.1:${PORT} →「电脑」页 →「显示配对二维码」→「USB 连接二维码」`);
console.log("2. 手机 App 首页点「扫码连接」扫它（地址会是 http://127.0.0.1:" + PORT + "）");
console.log("3. 或者手机 App 手动填 http://127.0.0.1:" + PORT + " 并填上 token");
console.log("断开 USB 后该地址会失效，需要改回 Wi-Fi 局域网地址。");
