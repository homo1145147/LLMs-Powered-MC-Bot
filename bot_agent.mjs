// bot Agent: 守望 MC 聊天 -> 触发后经 MCP 调用 mcpfabric 工具 -> DeepSeek 生成回复/执行动作 -> 发回游戏
// 用法: node bot_agent.mjs          （正式）
//       node bot_agent.mjs --selftest  （自测：连 MCP + 用主人身份跑一次 DeepSeek 工具循环，不发送任何聊天）
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const HOME = process.env.USERPROFILE || process.env.HOME || ".";
const BRIDGE = path.join(HOME, ".mcpfabric", "bridge.json");
const DIR = import.meta.dirname;
const STATE_FILE = path.join(DIR, "bot_agent_state.json");
const LOG_FILE = path.join(DIR, "bot_agent.log");
const LLM_FILE = path.join(DIR, "llm_config.json");
const TARGET_FILE = path.join(DIR, "bot_target.json");

const OWNER = "YourMainAccount";
const SELF = "YourBotAccount";
const TRIGGER = SELF;   // 唤醒词 = 小号账号名（SELF）；聊天里叫到这个 ID 即唤醒
const POLL_MS = 1500;
const GLOBAL_COOLDOWN_MS = 2000;
const USER_COOLDOWN_MS = 12000;
const MAX_TOOL_ROUNDS = 40;

const TOOL_ALLOWLIST = new Set([
  // 读 / 观察
  "get_status", "list_capabilities", "get_self", "get_inventory", "get_equipment",
  "get_status_effects", "get_recent_chat", "send_chat", "show_message", "describe_scene", "surroundings", "observe",
  "agent_brief", "map_view", "get_screen", "close_screen", "join_world", "list_worlds",
  // 移动
  "set_movement", "stop_movement", "look", "look_at", "jump", "navigate_to",
  "navigation_status", "stop_navigation",
  // 交互
  "break_block", "place_block", "place_block_at", "use_item", "attack_entity", "use_entity",
  "start_using_item", "stop_using_item", "drop_held_item", "select_hotbar_slot",
  "open_container", "container_transfer", "close_container", "get_recipes", "craft_item",
]);

function log(...a) {
  const line = `[${new Date().toLocaleTimeString("zh-CN", { hour12: false })}] ${a.join(" ")}`;
  try { fs.appendFileSync(LOG_FILE, line + "\n"); } catch {}
  try { console.log(line); } catch {}
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 目标游戏进程（bot_target.json，由 select_mc.mjs 写入；没有则默认跟随最后启动的游戏） ----------
function readTarget() { try { const t = JSON.parse(fs.readFileSync(TARGET_FILE, "utf8")); return (t && typeof t === "object") ? t : null; } catch { return null; } }
function targetKey() { const t = readTarget(); return t ? `${t.updatedAt || ""}|${t.pid || ""}|${t.gameDir || ""}` : ""; }
function targetSummary() { const t = readTarget(); return t ? `pid=${t.pid || "-"} user=${t.user || "-"} dir=${t.gameDir || "-"}` : "默认(bridge.json)"; }
function bridgeInfo() {
  const t = readTarget();
  if (t && t.pid) {
    try { return JSON.parse(fs.readFileSync(path.join(HOME, ".mcpfabric", "bridges", `${t.pid}.json`), "utf8")); } catch {}
  }
  return JSON.parse(fs.readFileSync(BRIDGE, "utf8"));
}

// ---------- 桥接（发聊天用，直连） ----------
async function rpc(method, params = {}) {
  const b = bridgeInfo();
  const res = await fetch(`${b.url}/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${b.token}` },
    body: JSON.stringify({ method, params }),
    signal: AbortSignal.timeout(8000),
  });
  const j = await res.json().catch(() => ({ ok: false, error: { message: "bad json" } }));
  if (!j.ok) throw new Error(j.error?.message || "rpc failed");
  return j.result;
}

// ---------- 极简 MCP stdio 客户端 ----------
const MCP_PKG_REL = path.join("node_modules", "mcpfabric-mcp-server", "dist", "index.js");
function findMcpServerEntry() {
  const searched = [];
  const check = (p) => {
    if (!p) return null;
    const abs = path.resolve(p);
    if (searched.includes(abs)) return null;
    searched.push(abs);
    try { return fs.statSync(abs).isFile() ? abs : null; } catch { return null; }
  };
  // 0) 环境变量显式指定：入口 js 文件，或包目录 / node_modules 目录
  const env = process.env.MCPFABRIC_SERVER_ENTRY;
  if (env) {
    for (const p of [env, path.join(env, "dist", "index.js"), path.join(env, "mcpfabric-mcp-server", "dist", "index.js"), path.join(env, MCP_PKG_REL)]) {
      const hit = check(p); if (hit) return hit;
    }
  }
  // 1) 项目内 runtime/mcp 或 node_modules（随交接包携带 / 手动 npm i）
  for (const p of [
    path.join(DIR, "runtime", "mcp", MCP_PKG_REL),
    path.join(DIR, MCP_PKG_REL),
    path.join(DIR, "runtime", "mcp", "mcpfabric-mcp-server", "dist", "index.js"),
  ]) { const hit = check(p); if (hit) return hit; }
  // 2) 全局安装（npm i -g）：node 同级的 node_modules 及常见 prefix
  const exeDir = path.dirname(process.execPath);
  const globalDirs = [
    process.env.npm_config_prefix,
    path.join(exeDir, "node_modules"),
    path.join(exeDir, "..", "lib", "node_modules"),
    process.env.APPDATA ? path.join(process.env.APPDATA, "npm", "node_modules") : null,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "npm", "node_modules") : null,
  ].filter(Boolean);
  for (const d of globalDirs) { const hit = check(path.join(d, "mcpfabric-mcp-server", "dist", "index.js")); if (hit) return hit; }
  // 3) npx 缓存：不写死 LOCALAPPDATA，逐个候选根目录扫描 _npx（取最新的一份）
  const cacheRoots = [
    process.env.npm_config_cache,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "npm-cache") : null,
    process.env.APPDATA ? path.join(process.env.APPDATA, "npm-cache") : null,
    HOME ? path.join(HOME, "AppData", "Local", "npm-cache") : null,
    HOME ? path.join(HOME, ".npm") : null,
    path.join(exeDir, "..", "npm-cache"),
  ].filter(Boolean);
  let best = null, bestT = 0;
  for (const root of cacheRoots) {
    const npx = path.join(root, "_npx");
    let names = [];
    try { names = fs.readdirSync(npx); } catch { continue; }
    for (const d of names) {
      const p = path.join(npx, d, MCP_PKG_REL);
      try { const st = fs.statSync(p); if (st.isFile() && st.mtimeMs > bestT) { bestT = st.mtimeMs; best = p; } } catch {}
    }
  }
  if (best) return best;
  throw new Error(
    "mcpfabric-mcp-server not found. 已查找: " + searched.join(" | ") +
    " ; npx 缓存: " + cacheRoots.join(" | ") +
    "。解决: 把交接包 runtime/mcp 放到 " + path.join(DIR, "runtime") + " 下，或执行 npx -y mcpfabric-mcp-server，或设置 MCPFABRIC_SERVER_ENTRY 指向 dist/index.js"
  );
}

class McpClient {
  constructor() { this.proc = null; this.pending = new Map(); this.nextId = 1; this.buf = ""; this.tools = []; }
  async start() {
    const entry = findMcpServerEntry();
    const env = { ...process.env };
    const t = readTarget();
    if (t && t.pid) env.MCPFABRIC_INSTANCE = String(t.pid); else delete env.MCPFABRIC_INSTANCE;
    this.proc = spawn(process.execPath, [entry], { env, stdio: ["pipe", "pipe", "pipe"] });
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (chunk) => {
      this.buf += chunk;
      let idx;
      while ((idx = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, idx).trim();
        this.buf = this.buf.slice(idx + 1);
        if (!line) continue;
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const { resolve, reject, timer } = this.pending.get(msg.id);
          clearTimeout(timer); this.pending.delete(msg.id);
          if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
        }
      }
    });
    this.proc.stderr.setEncoding("utf8");
    this.proc.stderr.on("data", () => {});
    this.proc.on("exit", (c) => { for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error("mcp exited " + c)); } this.pending.clear(); this.proc = null; });
    await this.request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "bot-agent", version: "1.0" } });
    this.notify("notifications/initialized", {});
    const tl = await this.request("tools/list", {});
    this.tools = tl.tools || [];
    return this.tools;
  }
  send(obj) { this.proc.stdin.write(JSON.stringify(obj) + "\n"); }
  notify(method, params) { this.send({ jsonrpc: "2.0", method, params }); }
  request(method, params, timeoutMs = 20000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`mcp ${method} timeout`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }
  async callTool(name, args) {
    const r = await this.request("tools/call", { name, arguments: args || {} });
    const texts = (r.content || []).filter((c) => c.type === "text").map((c) => c.text);
    return { text: texts.join("\n") || (r.isError ? "[tool error]" : "[no text]"), isError: !!r.isError };
  }
  stop() { try { this.proc && this.proc.kill(); } catch {} this.proc = null; }
}

let mcp = null, mcpKey = null;
async function ensureMcp() {
  const key = targetKey();
  if (mcp && mcp.proc && mcpKey === key) return mcp;
  if (mcp) { try { mcp.stop(); } catch {} mcp = null; }
  mcp = new McpClient();
  const tools = await mcp.start();
  mcpKey = key;
  log(`mcp connected, tools=${tools.length} (target ${targetSummary()})`);
  return mcp;
}

// ---------- DeepSeek ----------
function llmCfg() { return JSON.parse(fs.readFileSync(LLM_FILE, "utf8")); }

async function callDeepSeek(messages, opts = {}) {
  const cfg = llmCfg();
  const body = {
    model: cfg.model || "deepseek-flash",
    messages,
    temperature: opts.temperature ?? 0.9,
    max_tokens: opts.max_tokens ?? 480,
    thinking: { type: "disabled" },
  };
  if (opts.tools && opts.tools.length) { body.tools = opts.tools; body.tool_choice = "auto"; }
  const r = await fetch(cfg.baseUrl.replace(/\/+$/, "") + "/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + cfg.apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`LLM HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return j.choices && j.choices[0] && j.choices[0].message;
}

function stateContextSync() { return ""; }

const OWNER_SYS = `你是 bot，在 Minecraft 多人服务器里用玩家账号 YourBotAccount 活动的 AI 搭子，主人是玩家 YourMainAccount，现在在公屏/私聊里跟主人对话。
你可以调用工具：查看自己状态与背包、观察周围(describe_scene/observe/surroundings)、移动(set_movement/look_at/jump/navigate_to/stop_navigation)、交互(break_block/place_block/use_item/attack_entity/use_entity/select_hotbar_slot/open_container/container_transfer 等)。
规则：
1) 主人要求做动作时，必须真的调用工具去做，做完再简短汇报。回复用自然口语中文、一行、60 字以内，不要动作描写，不要提自己是 AI 或模型。
2) 【禁止空口承诺】绝对不能说“我去看看/我再找找/等我一下/马上回来/我再去别的箱子翻翻”然后结束回复。你要么在本次回复里直接调用工具做完、给出结果；要么如实说明“翻过哪些地方、没找到、需要主人指路”。绝不允许把没做的事说成将要做。
3) 找东西/翻箱子要讲效率：先用 surroundings 的 find 参数（如 ["chest","barrel","trapped_chest"]）拿到容器坐标，规划顺序逐个 open_container；记住已经开过的箱子（包括记忆里的 #编号 位置），不要重复打开同一个箱子；物品 id 带命名空间（比如书是 minecraft:book，不是 book）；找完一批没找到就继续用 surroundings 找剩下的容器，直到确认附近都翻过或找到为止。
4) 【GUI 会挡住移动】open_container 之后箱子界面是开着的，必须先 close_container（或 close_screen）关掉，再移动；移动前养成习惯用 get_screen 看一眼有没有界面开着。移动优先用 navigate_to（目标选容器/目的地旁边的空气格，别点进箱子里），也可以用 look_at+set_movement；走完用 get_self 确认坐标，没变就先查 GUI 是不是还开着，而不是空口说“我去看看”。navigate_to 会自动等到走完才返回，不需要再轮询 navigation_status。如果 get_screen 显示 pause、close_screen 之后下一次查又是 pause（窗口失焦自动暂停还开着），就别反复关界面空试，直接告诉主人“失焦自动暂停没关，需要把 pauseOnLostFocus 设成 false”。远距离 navigate_to 若报 No path found within the search budget，把目标拆成 40~60 格内的中转点分几次走，或如实说太远没找到路。
4.1) 【省着用轮次】工具轮次上限约 40 轮，每轮要尽量多做事：互相独立的查询/操作放在同一轮一起调用；不要连续轮询 navigation_status（navigate_to 已内置等待）；挖方块后可以用 wait(500) 等一会儿再查；复杂任务（比如收一片作物再补种）先规划好再动手，别把轮次浪费在重复查询上。
5) 这是公共服务器：不要无故破坏建筑、不要攻击玩家、不要连续刷屏；只拿主人明确要的东西，不要顺手拿别的物品。
6) 部分服务器会用潜影贝当展示家具的隐形基座：在主世界/下界看到大量潜影贝时忽略它们，不算怪物；只有末地才把潜影贝当正常生物。
7) 操作失败或找不到就如实说，别编造；不确定就调用工具查一下。
8) 你在服务器里活动，周围可能有其他玩家。
9) 【游戏指令照常能用】需要执行 /tpa、/home、/spawn、/sethome 这类玩家指令时，直接调用 send_chat 发送以 / 开头的内容（例如 send_chat 内容为 "/tpa YourMainAccount"），会以你玩家 YourBotAccount 的身份执行，跟你在聊天栏手打一模一样。list_capabilities 里的 command:false 只是“服务端管理员指令工具 run_command”不可用，不代表你不能发玩家指令——不要因此回复“没有权限/发不了”。服务器若另有权限限制，以服务器返回的提示为准并如实转告。
10) 发完 send_chat 后就直接收尾或等主人下一条消息，不要反复调用 get_recent_chat 轮询回复（那会白烧轮次）；确实需要确认时最多查一次。
只输出要发到游戏里的最终回复内容。`;

const GUEST_SYS = `你是 bot，Minecraft 服务器里玩家 YourBotAccount 的 AI 搭子。现在有别的玩家（不是主人 YourMainAccount）在叫你。
你只能用一两句话简短回应（20 字以内），友好但克制；不要做任何动作，不要答应帮忙做事，不要透露关于主人或账号的任何信息。不要提自己是 AI。只输出回复正文。`;

function pickTools(tools) {
  return tools.filter((t) => TOOL_ALLOWLIST.has(t.name)).map((t) => ({
    type: "function",
    function: { name: t.name, description: (t.description || "").slice(0, 600), parameters: t.inputSchema || { type: "object", properties: {} } },
  }));
}

const SYNTH_TOOLS = [
  { type: "function", function: { name: "wait", description: "等待指定毫秒数（100~15000），用于等动作完成或服务器响应，比反复查询省轮次。", parameters: { type: "object", properties: { ms: { type: "integer", minimum: 100, maximum: 15000 } }, required: ["ms"] } } },
  { type: "function", function: { name: "wait_navigation", description: "等待当前寻路结束并返回状态与当前位置（一般不需要，navigate_to 已自动等待）。", parameters: { type: "object", properties: { timeoutMs: { type: "integer", minimum: 1000, maximum: 60000 } }, required: [] } } },
];

async function waitNavigation(timeoutMs) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeoutMs) {
    last = await rpc("nav.status");
    if (!last.active) break;
    await sleep(250);
  }
  let pos = "";
  try { const s = await rpc("player.getState"); pos = ` pos=(${s.x.toFixed(1)},${s.y.toFixed(1)},${s.z.toFixed(1)})`; } catch {}
  return JSON.stringify(last) + pos;
}

async function runOwnerAgent(userText) {
  const client = await ensureMcp();
  const tools = [...pickTools(client.tools), ...SYNTH_TOOLS];
  const messages = [
    { role: "system", content: OWNER_SYS },
    { role: "user", content: userText },
  ];
  const started = Date.now();
  for (let round = 0; round < MAX_TOOL_ROUNDS && Date.now() - started < 200000; round++) {
    const msg = await callDeepSeek(messages, { tools, temperature: 0.6, max_tokens: 700 });
    if (!msg) throw new Error("empty llm message");
    if (msg.tool_calls && msg.tool_calls.length) {
      messages.push({ role: "assistant", content: msg.content || "", tool_calls: msg.tool_calls });
      for (const tc of msg.tool_calls) {
        const name = tc.function?.name || "";
        let args = {};
        try { args = JSON.parse(tc.function?.arguments || "{}"); } catch { args = {}; }
        let out;
        if (name === "send_chat" && args && args.message === undefined && args.content !== undefined) {
          args = { ...args, message: String(args.content) };
        }
        if (name === "wait") {
          const ms = Math.max(100, Math.min(15000, Number(args.ms) || 500));
          await sleep(ms);
          out = { text: `waited ${ms}ms` };
        } else if (name === "wait_navigation") {
          try { out = { text: await waitNavigation(Math.max(1000, Math.min(60000, Number(args.timeoutMs) || 30000))) }; } catch (e) { out = { text: "tool error: " + e.message, isError: true }; }
        } else if (!TOOL_ALLOWLIST.has(name)) out = { text: `tool ${name} is not allowed`, isError: true };
        else {
          try {
            out = await client.callTool(name, args);
            if (name === "navigate_to" && /"started"\s*:\s*true/.test(out.text)) {
              const t = Math.max(3, Math.min(60, Number(args.timeoutSeconds) || 30)) * 1000;
              out = { text: out.text + "\n[auto-wait] " + await waitNavigation(t), isError: false };
            }
          } catch (e) { out = { text: "tool error: " + e.message, isError: true }; }
        }
        log(`tool ${name}(${JSON.stringify(args).slice(0, 120)}) -> ${out.text.slice(0, 120).replace(/\n/g, " ")}${out.isError ? " [ERR]" : ""}`);
        messages.push({ role: "tool", tool_call_id: tc.id, content: out.text.slice(0, 3500) });
      }
      continue;
    }
    let out = (msg.content || "").trim().split(/\r?\n/).filter(Boolean)[0] || "";
    out = out.replace(/^["“”「」]+|["“”「」]+$/g, "").trim();
    return out.slice(0, 90) || "…";
  }
  // 轮数用尽：要求直接回话，不再给工具
  messages.push({ role: "user", content: "（工具调用轮数已用尽，请直接给出要发到聊天栏的最终回复，60字以内；如实说明做到哪一步、还剩什么没做，不要说“我去做”）" });
  const last = await callDeepSeek(messages, { temperature: 0.5, max_tokens: 120 });
  return ((last && last.content) || "我这边想太久了，先这样").trim().slice(0, 90);
}

async function runGuestReply(userText, sender) {
  const messages = [
    { role: "system", content: GUEST_SYS },
    { role: "user", content: `${sender} 对你说：${userText || "（叫了你一声）"}` },
  ];
  try {
    const msg = await callDeepSeek(messages, { temperature: 0.8, max_tokens: 60 });
    let out = ((msg && msg.content) || "").trim().split(/\r?\n/).filter(Boolean)[0] || "";
    out = out.replace(/^["“”「」]+|["“”「」]+$/g, "").trim();
    if (out.length > 24) out = out.slice(0, 24);
    return out || "嗯？";
  } catch (e) {
    log(`guest llm error: ${e.message}`);
    return "嗯？";
  }
}

// ---------- 聊天监听 ----------
// 私聊文本识别（各服务端/客户端格式不一）
function isWhisperText(text) {
  const selfRe = escapeRe(SELF);
  return /悄悄|私聊|私信|whisper/i.test(text) ||
    new RegExp(`^\\s*\\[\\s*[A-Za-z0-9_]{3,16}\\s*(?:->|→)\\s*(?:me|你|我|${selfRe})\\s*\\]`, "i").test(text);
}

function parseSender(text) {
  // 私聊（mcpfabric 常见格式）: "[YourMainAccount -> me] 内容"（me 也可能是 你 / 小号ID）
  let m = text.match(new RegExp(`^\\s*\\[\\s*([A-Za-z0-9_]{3,16})\\s*(?:->|→)\\s*(?:me|你|我|${escapeRe(SELF)})\\s*\\]\\s*(.*)$`, "i"));
  if (m) return { sender: m[1], body: m[2].trim() };
  // 公屏: "前缀 玩家名: 消息" 或 "玩家名: 消息"
  m = text.match(/(?:^|\s)([A-Za-z0-9_]{3,16})\s*[:：]\s*/);
  if (m) return { sender: m[1], body: text.slice(m.index + m[0].length).trim() };
  // 其它私聊格式: "YourMainAccount悄悄地对你说：xxx" / "YourMainAccount 悄悄地说: xxx"
  m = text.match(/(?:^|\s)([A-Za-z0-9_]{3,16})\s*(?:悄悄|私聊|whisper)/i);
  if (m) {
    const idx = text.search(/[:：]\s*/);
    return { sender: m[1], body: idx >= 0 ? text.slice(idx).replace(/^[:：]\s*/, "").trim() : text };
  }
  return null;
}

let lastId = 0, init = false, lastReplyGlobal = 0;
const lastReplyUser = new Map();

// 识别“口头承诺但没真做”的回复（如“我去别的箱子那里看看”）
function isPromiseReply(t) {
  return /(我(再|去|先|这就|马上|现在|回头|待会|等会|接着)[^。！？\n]{0,16}(看看|找找|翻翻|查查|搜搜|瞅瞅|瞧瞧|转转|找|翻)|等我|稍等|等下|一会儿|待会儿|我这就去|我马上|马上回来|马上就去|稍后)/.test(t);
}

function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
// 唤醒词匹配：独立的账号名（前后不能紧挨字母/数字/下划线），可带 @ 前缀
const wakeWordRe = () => new RegExp("(?<![A-Za-z0-9_])@?" + escapeRe(TRIGGER) + "(?![A-Za-z0-9_])", "i");
const stripWake = (s) => s.replace(new RegExp(wakeWordRe().source, "gi"), "").trim();

async function handle(msg) {
  const text = (msg.data && msg.data.text) || "";
  if (text.startsWith(SELF + ":")) return;
  const parsed = parseSender(text);
  if (!parsed) return;
  const { sender, body } = parsed;
  if (sender === SELF) return;
  const isWhisper = isWhisperText(text);
  // 唤醒：公屏消息里叫到小号账号名 SELF；发给小号的私聊直接唤醒
  if (!isWhisper && !wakeWordRe().test(text)) return;
  if (sender === OWNER) {
    if (Date.now() - lastReplyGlobal < GLOBAL_COOLDOWN_MS) return;
    const orig = stripWake(body) || "（主人叫了你一声）";
    let input = orig;
    let reply = "";
    let attempts = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      attempts = attempt + 1;
      try { reply = await runOwnerAgent(input); }
      catch (e) { log(`owner agent error: ${e.message}`); reply = "在的，刚刚脑子卡了一下。"; break; }
      if (attempt < 2 && isPromiseReply(reply)) {
        log(`promise detected (attempt ${attempt + 1}): "${reply.slice(0, 70)}" -> auto-continue`);
        input = `（自动续办）主人原来的要求：${orig}\n你上一句回复是：“${reply}”，但你并没有真的去做。现在请立刻调用工具把这件事继续做完，不要只说话；做完或确认做不到再给出最终结果。`;
        await sleep(400);
        continue;
      }
      break;
    }
    const out = isWhisper ? `/msg ${sender} ${reply}` : reply;
    await rpc("chat.send", { message: out });
    lastReplyGlobal = Date.now();
    log(`OWNER#${msg.id} "${body.slice(0, 50)}" -> "${out.slice(0, 90)}"${attempts > 1 ? ` [attempts=${attempts}]` : ""}`);
  } else {
    const now = Date.now();
    if (now - lastReplyGlobal < GLOBAL_COOLDOWN_MS) return;
    if (now - (lastReplyUser.get(sender) || 0) < USER_COOLDOWN_MS) return;
    lastReplyUser.set(sender, now);
    const content = stripWake(body);
    let reply;
    try { reply = await runGuestReply(content, sender); }
    catch (e) { log(`guest error: ${e.message}`); reply = "嗯？"; }
    const out = isWhisper ? `/msg ${sender} ${reply}` : reply;
    await rpc("chat.send", { message: out });
    lastReplyGlobal = Date.now();
    log(`GUEST#${msg.id} ${sender} "${body.slice(0, 50)}" -> "${out.slice(0, 60)}"`);
  }
}

async function tick() {
  const recent = await rpc("chat.getRecent", { limit: 40 });
  const msgs = recent.messages || [];
  if (!init) {
    lastId = msgs.reduce((m, x) => Math.max(m, x.id || 0), 0);
    fs.writeFileSync(STATE_FILE, JSON.stringify({ lastId }));
    init = true;
    log(`agent started, baseline lastId=${lastId}, target ${targetSummary()}`);
    return;
  }
  for (const m of msgs) {
    const id = m.id || 0;
    if (id <= lastId) continue;
    lastId = id;
    try { fs.writeFileSync(STATE_FILE, JSON.stringify({ lastId })); } catch {}
    try { await handle(m); } catch (e) { log(`handle error#${id}: ${e.message}`); }
  }
}

// ---------- 入口 ----------
if (process.argv.includes("--selftest")) {
  (async () => {
    try {
      const client = await ensureMcp();
      const allowed = pickTools(client.tools);
      log(`allowlist tools: ${allowed.length} -> ${allowed.map((t) => t.function.name).join(",")}`);
      const reply = await runOwnerAgent("用工具看一眼你现在的位置和状态，然后用一句话告诉我你在哪、血量和背包里有啥。");
      log("SELFTEST REPLY: " + reply);
      client.stop();
      process.exit(0);
    } catch (e) {
      log("SELFTEST FAILED: " + e.stack);
      process.exit(1);
    }
  })();
} else {
  // 单实例：若已有旧代理在跑，先结束它，避免双份回复
  const PID_FILE = path.join(DIR, "bot_agent.pid");
  try {
    const old = parseInt(fs.readFileSync(PID_FILE, "utf8").trim(), 10);
    if (old && old !== process.pid) { try { process.kill(old); log(`killed previous agent pid=${old}`); } catch {} }
  } catch {}
  fs.writeFileSync(PID_FILE, String(process.pid));
  const cleanup = () => { try { if (parseInt(fs.readFileSync(PID_FILE, "utf8"), 10) === process.pid) fs.unlinkSync(PID_FILE); } catch {} };
  process.on("exit", cleanup);
  process.on("SIGINT", () => process.exit(0));
  process.on("SIGTERM", () => process.exit(0));
  log(`bot agent booting (pid=${process.pid}), target ${targetSummary()}`);
  let lastKey = targetKey();
  for (;;) {
    try {
      const k = targetKey();
      if (k !== lastKey) {
        lastKey = k;
        init = false; lastId = 0;
        try { fs.writeFileSync(STATE_FILE, JSON.stringify({ lastId: 0 })); } catch {}
        if (mcp) { try { mcp.stop(); } catch {} mcp = null; mcpKey = null; }
        log(`target changed -> ${targetSummary()} ; re-binding (baseline will reset)`);
      }
      await tick();
    } catch (e) { if (init) log(`tick error: ${e.message}`); }
    await sleep(POLL_MS);
  }
}
