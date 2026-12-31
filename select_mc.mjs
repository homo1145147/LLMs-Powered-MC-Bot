// select_mc.mjs — 选择/切换 bot1 代理要桥接的 Minecraft 进程
// 用法: node select_mc.mjs select   启动前：自动搜索已运行的 MC 进程并选定目标
//       node select_mc.mjs switch   运行中：切换目标（代理会自动重绑，无需关闭代理）
//       node select_mc.mjs list     仅列出当前 MC 进程与目标
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import readline from "node:readline";

const DIR = import.meta.dirname;
const HOME = process.env.USERPROFILE || process.env.HOME || ".";
const TARGET_FILE = path.join(DIR, "bot1_target.json");
const PID_FILE = path.join(DIR, "bot1_agent.pid");
const MODE = (process.argv[2] || "select").toLowerCase();

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((res) => rl.question(q, (a) => res(a.trim())));
const done = (code = 0) => { try { rl.close(); } catch {} process.exit(code); };

// ---- 枚举 MC（java）进程：PID / --username / --gameDir ----
function listMcProcesses() {
  const ps = '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter "name=\'java.exe\' or name=\'javaw.exe\'" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress';
  let out = "";
  try {
    out = execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8", timeout: 25000, windowsHide: true });
  } catch (e) {
    return { error: "查询进程失败（PowerShell 不可用？）: " + e.message };
  }
  let arr;
  try { arr = JSON.parse((out || "").trim() || "[]"); } catch { arr = []; }
  if (!Array.isArray(arr)) arr = [arr];
  const res = [];
  for (const p of arr) {
    const cmd = p.CommandLine || "";
    if (!/minecraft/i.test(cmd) && !/--gameDir/i.test(cmd)) continue;
    const user = (cmd.match(/--username\s+(\S+)/) || [])[1] || "?";
    let gameDir = (cmd.match(/--gameDir\s+"([^"]+)"/) || [])[1] || (cmd.match(/--gameDir\s+(\S+)/) || [])[1] || "";
    if (!gameDir) {
      // 退化：从 -cp 第一项推断（...\versions\<实例>\<实例>.jar）
      const cp = (cmd.match(/(?:-cp|-classpath)\s+"([^"]+)"/) || [])[1] || "";
      const first = cp.split(";")[0];
      if (first && /[\\/]versions[\\/]/i.test(first)) gameDir = path.dirname(first);
    }
    gameDir = gameDir.replace(/[\\/]+$/, "");
    res.push({ pid: p.ProcessId, user, gameDir });
  }
  res.sort((a, b) => a.pid - b.pid);
  return { list: res };
}

function bridgeActive(pid) {
  try { return fs.existsSync(path.join(HOME, ".mcpfabric", "bridges", `${pid}.json`)); } catch { return false; }
}

function readTarget() {
  try { return JSON.parse(fs.readFileSync(TARGET_FILE, "utf8")); } catch { return null; }
}
function writeTarget(t) {
  fs.writeFileSync(TARGET_FILE, JSON.stringify(t, null, 2));
}

function agentRunning() {
  try {
    const pid = parseInt(fs.readFileSync(PID_FILE, "utf8").trim(), 10);
    if (!pid) return 0;
    process.kill(pid, 0);
    return pid;
  } catch { return 0; }
}

// ---- 检查实例 mods 里是否装了 mcpfabric 模组（不自动拷贝/不分发模组） ----
function checkMcpMod(gameDir) {
  const modsDir = path.join(gameDir, "mods");
  let found = [];
  try {
    found = fs.readdirSync(modsDir).filter((f) => /^mcpfabric-.*\.jar$/i.test(f));
  } catch {
    console.log(`[错误] 未找到 mods 文件夹：${modsDir}`);
    return false;
  }
  if (found.length) {
    console.log(`[OK] mods 中已安装：${found.join(", ")}`);
    return true;
  }
  console.log(`[错误] 未在 ${modsDir} 找到 mcpfabric 模组（mcpfabric-*.jar）。`);
  console.log("       请先安装与 Minecraft 版本匹配的 mcpfabric 模组（仅客户端需要，服务端无需安装）：");
  console.log("       1) 从 Modrinth / GitHub Releases 下载对应 MC 版本的 jar，例如 mcpfabric-1.5.0+26.2.jar");
  console.log("       2) 放进上面这个 mods 文件夹");
  console.log("       3) 重启该 Minecraft 实例并进入世界，然后重新运行本脚本");
  console.log("       已拒绝搭建桥接。");
  return false;
}

function printList(list) {
  if (!list.length) { console.log("（没有发现正在运行的 Minecraft 进程）"); return; }
  list.forEach((p, i) => {
    console.log(`  [${i + 1}] user=${p.user}  pid=${p.pid}${bridgeActive(p.pid) ? "  (mcpfabric 桥接在线)" : ""}`);
    console.log(`      dir=${p.gameDir || "（未知，无法从命令行解析）"}`);
  });
}

async function main() {
  const cur = readTarget();
  if (MODE === "list") {
    const r = listMcProcesses();
    if (r.error) { console.log(r.error); return done(1); }
    console.log("当前运行的 Minecraft 进程：");
    printList(r.list);
    console.log("当前目标：" + (cur ? `pid=${cur.pid || "-"} user=${cur.user || "-"} dir=${cur.gameDir}` : "（未指定，默认跟随最后启动的游戏）"));
    return done(0);
  }

  console.log(MODE === "switch" ? "== 切换代理桥接的 Minecraft 进程 ==" : "== 选择要桥接的 Minecraft 进程 ==");
  const r = listMcProcesses();
  if (r.error) console.log(r.error);
  const procs = r.list || [];
  console.log("检测到正在运行的 Minecraft 进程：");
  printList(procs);

  let chosen = null; // { pid, user, gameDir }

  if (procs.length === 1) {
    chosen = procs[0];
    console.log(`\n自动选择唯一的进程：user=${chosen.user} pid=${chosen.pid}`);
  } else if (procs.length > 1) {
    if (!process.stdin.isTTY) {
      // 非交互（被脚本/后台调用）：优先沿用当前目标；否则选唯一有桥接的进程
      chosen = procs.find((p) => cur && cur.pid === p.pid) || procs.filter((p) => bridgeActive(p.pid))[0] || null;
      if (!chosen) {
        console.log("非交互模式且无法自动判断要桥接哪个进程（多个进程且未指定目标），请在交互窗口运行本脚本选择。");
        return done(1);
      }
      console.log(`\n非交互模式：自动选择 user=${chosen.user} pid=${chosen.pid}`);
    } else {
      console.log("");
      for (let tries = 0; tries < 5 && !chosen; tries++) {
        const ans = await ask(`发现 ${procs.length} 个进程，请输入要使用的编号 (1-${procs.length})，直接回车取消: `);
        if (!ans) break;
        const idx = parseInt(ans, 10);
        if (idx >= 1 && idx <= procs.length) chosen = procs[idx - 1];
        else console.log("输入无效，请重新输入。");
      }
      if (!chosen) { console.log("已取消。"); return done(1); }
    }
  } else {
    // 没有已启动的 MC 进程：要求指定版本文件夹
    console.log("\n没有找到正在运行的 Minecraft 进程，请指定版本文件夹（实例目录，即 mods 所在的那个文件夹）。");
    for (let tries = 0; tries < 5 && !chosen; tries++) {
      const ans = await ask("请输入版本文件夹路径（可直接把文件夹拖进窗口）: ");
      if (!ans) break;
      const p = ans.replace(/^["']|["']$/g, "").trim();
      if (p && fs.existsSync(p) && fs.statSync(p).isDirectory()) {
        chosen = { pid: null, user: "", gameDir: p };
      } else {
        console.log("路径不存在或不是文件夹，请重新输入。");
      }
    }
    if (!chosen) { console.log("已取消。"); return done(1); }
  }

  // 检查 mcpfabric 模组：没装就拒绝搭建桥接
  if (!checkMcpMod(chosen.gameDir)) return done(1);
  if (chosen.pid && !bridgeActive(chosen.pid)) {
    console.log("[提示] 该进程当前没有 mcpfabric 桥接（模组刚装/游戏还没进世界）。");
    console.log("       请重启该 Minecraft 实例并进入世界；代理启动后会等它上线。");
  }
  if (!chosen.pid) {
    console.log("[提示] 未指定运行中的进程：启动后代理会等待任意一个带 mcpfabric 的游戏上线（默认跟随最后启动的实例）。");
  }

  writeTarget({
    pid: chosen.pid || null,
    user: chosen.user || "",
    gameDir: chosen.gameDir,
    updatedAt: Date.now(),
  });
  console.log(`\n已保存目标：user=${chosen.user || "-"} pid=${chosen.pid || "-"} dir=${chosen.gameDir}`);

  if (MODE === "switch") {
    const apid = agentRunning();
    if (apid) console.log(`代理正在运行（pid=${apid}），约 2 秒内会自动切换到新目标，无需关闭代理。`);
    else console.log("代理当前未运行；目标已保存，下次启动时生效。");
  }
  done(0);
}

main().catch((e) => { console.log("出错：" + e.message); done(1); });
