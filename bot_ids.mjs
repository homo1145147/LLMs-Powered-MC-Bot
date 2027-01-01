// bot_ids.mjs: 读取 / 校验 / 写入 bot_agent.mjs 顶部的 OWNER 与 SELF 常量（供 start_bot.bat 调用）
// 用法: node bot_ids.mjs get                     输出 "OWNER,SELF"；退出码 0=已填写 1=未填写
//       node bot_ids.mjs check                   只查状态，不输出；退出码 0=已填写 1=未填写
//       node bot_ids.mjs set <OWNER> <SELF>      写入账号（参数留空=保持原值）
// 退出码: 0 成功; 1 未填写; 2 OWNER 不合法; 3 SELF 不合法; 4 OWNER 与 SELF 相同; 5 文件/常量缺失
import fs from "node:fs";
import path from "node:path";

const FILE = path.join(import.meta.dirname, "bot_agent.mjs");

// 视为“未填写”的占位字符串（空字符串 + 模板/示例占位名），小写比较
const PLACEHOLDERS = new Set([
  "", "yourmainaccount", "yourbotaccount", "your_main_account", "your_bot_account",
  "yourmain", "yourbot", "your_main", "your_bot", "owner", "self",
  "owner_account", "bot_account", "main_account", "change_me", "changeme", "todo", "tbd", "none", "null",
]);
const NAME_RE = /^[A-Za-z0-9_]{3,16}$/; // Minecraft 正版用户名规则

function readConst(src, name) {
  const m = src.match(new RegExp(`const\\s+${name}\\s*=\\s*"([^"]*)"`));
  return m ? m[1] : null;
}
function isUnfilled(v) { return v === null || PLACEHOLDERS.has(String(v).trim().toLowerCase()); }
function isConfigured(src) {
  const o = readConst(src, "OWNER"), s = readConst(src, "SELF");
  return isUnfilled(o) || isUnfilled(s) ? false : true;
}

let src;
try { src = fs.readFileSync(FILE, "utf8"); }
catch (e) { console.error("cannot read bot_agent.mjs: " + e.message); process.exit(5); }

const cmd = (process.argv[2] || "get").toLowerCase();

if (cmd === "get") {
  const o = readConst(src, "OWNER") ?? "", s = readConst(src, "SELF") ?? "";
  console.log(o + "," + s);
  process.exit(isConfigured(src) ? 0 : 1);
}

if (cmd === "check") {
  process.exit(isConfigured(src) ? 0 : 1);
}

if (cmd === "set") {
  if (readConst(src, "OWNER") === null || readConst(src, "SELF") === null) process.exit(5);
  let owner = String(process.argv[3] ?? "").trim();
  let self = String(process.argv[4] ?? "").trim();
  if (!owner) owner = readConst(src, "OWNER");
  if (!self) self = readConst(src, "SELF");
  if (isUnfilled(owner) || !NAME_RE.test(owner)) process.exit(2);
  if (isUnfilled(self) || !NAME_RE.test(self)) process.exit(3);
  if (owner.toLowerCase() === self.toLowerCase()) process.exit(4);
  let out = src
    .replace(/(const\s+OWNER\s*=\s*")[^"]*(")/, `$1${owner}$2`)
    .replace(/(const\s+SELF\s*=\s*")[^"]*(")/, `$1${self}$2`);
  // 系统提示词里若还留着示例占位账号名，一并替换成真实账号
  out = out.split("YourMainAccount").join(owner).split("YourBotAccount").join(self);
  fs.writeFileSync(FILE, out);
  console.log(owner + "," + self);
  process.exit(0);
}

console.error("usage: node bot_ids.mjs get|check|set <OWNER> <SELF>");
process.exit(64);
