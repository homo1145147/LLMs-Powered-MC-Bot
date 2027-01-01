# bot 代理交接文档

> 版本：2026-12-31 · 适用：Minecraft Java 26.2 + Fabric 0.20.1（Windows）

---

## 1. 这是什么

一套让外部 AI（DeepSeek API）通过 **MCP** 接管 Minecraft 玩家账号 `YourBotAccount`（小号）的代理程序：

- 守望游戏公屏/私聊，公屏消息里叫到小号账号名 **`SELF`**（唤醒词，不区分大小写）或收到发给小号的私聊就响应；
- 主人 `YourMainAccount` 发话：走 Agent 循环——模型可调用 40+ 个游戏工具（观察/移动/交互/合成/容器/发指令），最多 40 轮工具调用、200 秒，做完再用一句话汇报；
- 其他玩家发话：只做纯聊天回复（≤20 字），不给任何工具、不答应办事、不泄露主人信息；
- 回话以 `YourBotAccount: ...` 发到公屏（私聊触发则用 `/msg` 回复）。

---

## 2. 架构与数据流

```
玩家 YourMainAccount 在游戏公屏/私聊发: "YourBotAccount 帮我找本书"
        │  (Minecraft 服务器广播)
        ▼
小号客户端 YourBotAccount（Fabric 26.2，装了 mcpfabric 模组）
        │  mcpfabric 在游戏内起本地 HTTP 桥: 127.0.0.1:25599（Bearer token，仅本机）
        ▼
mcpfabric-mcp-server（Node，MCP stdio 子进程，146 个工具，代理按白名单放行 41 个）
        ▲  tools/call（JSON-RPC over stdio）
        │
bot_agent.mjs（常驻 Node 脚本，本包核心）
   ├─ 每 1.5s 调桥接 chat.getRecent 监听聊天，识别唤醒词（小号账号名 SELF）/发送者
   ├─ 调 DeepSeek API（OpenAI 兼容 /chat/completions，function calling）
   └─ 用桥接 chat.send 把最终回复/指令发回游戏
        ▲  HTTPS
        │
DeepSeek API（baseUrl=https://api.deepseek.com，model=deepseek-flash，关闭思考模式）
```

关键点：**世界交互（读状态、移动、挖放、开箱、合成、发指令）由 DeepSeek 经 MCP 工具完成**；`bot_agent.mjs` 只负责触发、编排工具循环、发最终回复。

---

## 3. 运行环境与版本

| 项 | 值 |
|---|---|
| 操作系统 | Windows 10/11 |
| Minecraft | Java 版 **26.2**，**Fabric Loader 0.20.1**，Java 25（实例自带 `zulu-25`） |
| 小号实例目录 | `<你的启动器实例目录>`（示例：`...\versions\26.2-Fabric 0.20.1`） |
| 大号实例目录 | 另一个实例（账号 `YourMainAccount`，不参与本代理） |
| 关键 mod | `mcpfabric-1.5.0+26.2.jar` + `fabric-api-0.161.1+26.2.jar`（放客户端 `mods/`，**服务端无需安装**） |
| Node.js | ≥ 22.16（建议 22 LTS；`fetch` / `AbortSignal.timeout` / `node:sqlite` 需要） |
| MCP 服务端 | npm 包 `mcpfabric-mcp-server` 1.5.0（首次联网 `npx -y mcpfabric-mcp-server` 缓存，或放一份到 `runtime/mcp/node_modules/`） |
| 模型 | DeepSeek `deepseek-flash`，`thinking:{type:"disabled"}`，非思考模式（延迟约 0.3~0.6s） |
| 服务器 | 任意多人服务器（若服务器有登录插件，进服后需 `/login <密码>`；密码不写入任何文件） |
| 桥接 | `http://127.0.0.1:25599`，token 由模组自动生成；运行中写入 `%USERPROFILE%\.mcpfabric\bridge.json`，MCP 端自动读取 |

> 说明：大号 `YourMainAccount` 与小号 `YourBotAccount` 可同时在线（两个实例）；代理只挂在小号客户端上，服务端不需要装任何 mod。

---

## 4. 包内文件清单

| 文件 | 说明 |
|---|---|
| `交接文档.md` | 本文件 |
| `bot_agent.mjs` | **代理主程序**（守望聊天 + DeepSeek 工具循环 + 回话），约 22 KB |
| `start_bot.bat` | **一键启动入口**（菜单：启动/停止/日志/自检/状态；GBK 编码，双击即用） |
| `llm_config.example.json` | DeepSeek 配置模板（**真实 key 未打进包**，需自己填） |
| `mc-bridge.mjs` | 调试小工具：直接调桥接 RPC，例如 `node mc-bridge.mjs info.status` |
| `select_mc.mjs` | 启动前/运行中选择或切换要桥接的 MC 进程；检查实例 `mods\` 是否装了 mcpfabric 模组，没装则**拒绝搭建桥接**并提示安装（不自动拷贝/不分发模组） |
| `bot_ids.mjs` | 读取/校验/写入 `bot_agent.mjs` 的 `OWNER` / `SELF`（`get` / `check` / `set <OWNER> <SELF>`；空值或 `YourMainAccount`、`YourBotAccount` 等占位符视为未填写），供 `start_bot.bat` 首次配置与菜单 7 调用 |
| `参考配置/mcpfabric.config.json` | 小号实例的模组配置参考（token 等已脱敏） |
| `参考配置/mods-清单.txt` | 小号实例相关 mod 版本清单 |

运行时代文件（**不在包内**，自动生成在工作目录）：`llm_config.json`（含 API key，注意保密）、`bot_target.json`（当前桥接目标：pid / user / gameDir / updatedAt，由 `select_mc.mjs` 写入）、`bot_agent.log`（触发/工具调用/回复日志）、`bot_agent_state.json`（已处理聊天 id）、`bot_agent.pid`（单实例锁）。

---

## 5. 快速上手（换机器 / 交给别人）

1. 解压本包到任意**不含中文/空格**的目录（如 `D:\bot\`），不要直接放在压缩包里运行。
2. 复制 `llm_config.example.json` 为 `llm_config.json`，填入自己的 DeepSeek key（见 §7.1）。
3. 准备 Minecraft 端：
   - 安装 MC 26.2 + Fabric Loader ≥0.19.5 + Java 25；
   - `mods/` 放 `mcpfabric-1.5.0+26.2.jar` 和对应 26.2 的 Fabric API；
   - 首次启动游戏后生成 `config/mcpfabric.config.json`，按 §7.2 改好（`enableCommands:true`、`enableWorldWrite:false` 等）；
   - 在 `options.txt` 里设 `pauseOnLostFocus:false`（**必须**，见 §9 坑 1）；
   - 登录小号进服务器（VeloAuth 需 `/login <密码>`）。
4. 首次需联网执行一次 `npx -y mcpfabric-mcp-server` 把 MCP 服务端缓存到本机（`bot_agent.mjs` 会自动在 `%LOCALAPPDATA%\npm-cache\_npx\*\node_modules\mcpfabric-mcp-server\dist\index.js` 里找入口；也可手动把 `node_modules` 放到 `runtime/mcp/` 下实现离线）。
5. 双击 `start_bot.bat` → 若 `OWNER` / `SELF` 还未填写（空字符串或占位符）会先要求输入这两个账号 → 菜单选 **1**（先自动搜索并选择 MC 进程：无进程时提示输入版本文件夹、多进程时列出 userName/pid 让你选；若实例 `mods\` 没装 mcpfabric 会拒绝搭建桥接并提示去安装）→ 启动（窗口开着 = 代理在跑，实时打印日志）。运行中可用菜单 **6** 不关代理切换桥接的游戏进程，菜单 **7**（或 `start_bot.bat ids`）随时改账号。
6. 游戏里用主人账号发：`YourBotAccount 在吗`（把 `YourBotAccount` 换成你填的 SELF 账号名），2 秒内应看到 `YourBotAccount: ...` 回复。

---

## 6. 日常使用

### 6.1 `start_bot.bat` 控制台

| 菜单 | 作用 |
|---|---|
| 1 启动 | 前台运行代理，实时显示日志；重复启动会自动顶掉旧代理（单实例） |
| 2 停止 | 按 `bot_agent.pid` 结束进程 |
| 3 日志 | 显示 `bot_agent.log` 最近 25 行 |
| 4 自检 | 连 MCP + DeepSeek 跑一轮只读工具循环，**不发任何聊天** |
| 5 状态 | 查看代理是否运行、pid，以及当前桥接目标（pid/user/gameDir） |
| 6 切换进程 | 不关闭代理，重新选择一个正在运行的 MC 进程作为桥接目标（见 §6.4） |
| 7 修改账号 | 修改 `bot_agent.mjs` 的 `OWNER` / `SELF`（显示当前值；直接回车 = 保持原值） |

- 首次打开菜单前若检测到 `OWNER` / `SELF` 为空或仍是占位符（`YourMainAccount` / `YourBotAccount` 等），会**强制要求先输入**两个账号并写回 `bot_agent.mjs`，之后才显示菜单；`start_bot.bat run` 也会做同样检查。
- 账号由 `bot_ids.mjs` 校验并写入：需为 3~16 位字母/数字/下划线、不能是占位符、`OWNER` 与 `SELF` 不能相同；写入时还会把系统提示词里的占位账号名一并替换成真实账号。

也支持命令行：`start_bot.bat run | stop | status | log | test | ids`（可用来建桌面快捷方式）。
**注意**：代理必须保持运行（窗口别关）；游戏没开也没关系，代理会自己等，桥接出现后自动接上；游戏重启后需重新 `/login`（代理不负责登录，除非有人帮它发 `/login`）。

### 6.2 游戏内用法（主人 `YourMainAccount`）

发含小号名字（`SELF`，即唤醒词）的公屏消息即可，例如（以下 `YourBotAccount` 均为 SELF 账号名）：

- `YourBotAccount 在吗` / `YourBotAccount 状态` / `YourBotAccount 周围` / `YourBotAccount 背包`（模型会调工具查了再答）
- `YourBotAccount 来 810 104 123553`（navigate_to 寻路；太远会自动拆段或如实说没找到路）
- `YourBotAccount 去别的箱子找找那本书`（surroundings 找箱子 → open_container → container_transfer，找不到会如实说翻过哪些）
- `YourBotAccount 把快捷栏里的骨头和剑丢出来`（select_hotbar_slot + drop_held_item）
- `YourBotAccount 把这些胡萝卜收了再补种回去`（break_block + select_hotbar_slot + use_item/place_block）
- `YourBotAccount 用 /tpa YourMainAccount 向我发起传送`（send_chat 发 `/` 开头内容，以玩家身份执行指令）
- `YourBotAccount 把金锭全做成金块`（get_recipes + craft_item）
- 其他闲聊（`YourBotAccount 跟大家打个招呼吧`）→ DeepSeek 口语回复，≤60 字

私聊 `/msg YourBotAccount 在吗` 直接触发（私聊本身就是发给小号的，不需要再叫名字），代理会用 `/msg YourMainAccount ...` 回你。

### 6.3 权限与冷却

- 唤醒词：`SELF` 账号名（代码里 `TRIGGER = SELF`，不区分大小写，需是独立的名字）；公屏消息里叫到小号名字才唤醒；发给小号的私聊直接唤醒。
- 主人 `YourMainAccount`：全工具（41 个白名单工具 + 2 个合成工具 `wait`/`wait_navigation`）。
- 其他玩家：只走纯聊天（无工具、≤20 字、不透露主人信息、不答应办事）。
- 冷却：全局 2 秒；每个非主人玩家 12 秒；回复自己（`YourBotAccount:` 开头）的消息会被忽略，防自问自答。
- 私聊触发自动用 `/msg <发送者>` 回复。

### 6.4 多实例与切换桥接进程

**启动时自动选进程**（菜单 1 / `start_bot.bat run` 会先跑 `select_mc.mjs select`）：
1. 自动枚举正在运行的 `java.exe/javaw.exe` 里的 Minecraft 进程（从命令行解析 `--username`、`--gameDir`，列出 `user / pid / dir`，并标出 `mcpfabric 桥接在线`）；
2. 找到 0 个 → 要求输入**版本文件夹路径**（实例目录，即 `mods` 所在目录）；找到 1 个 → 自动选中；找到多个 → 列出编号让你选（提供登录 userName 和 processPID）；
3. 检查 `<实例>\mods\` 是否有 `mcpfabric-*.jar`：有就提示 OK；**没有则拒绝搭建桥接**（不自动拷贝、不分发模组），提示去 Modrinth / GitHub Releases 下载与该 MC 版本匹配的 jar 放进 `mods\` 并重启游戏，然后退出（不写目标、不启动/不切换）；
4. 模组就绪后把选择写入 `bot_target.json`，然后进入正常启动流程。代理用 `MCPFABRIC_INSTANCE=<pid>` 启动 MCP 子进程，桥接 RPC 读取 `~/.mcpfabric/bridges/<pid>.json`。

**运行中切换**（菜单 6 / `start_bot.bat switch`，或直接 `node select_mc.mjs switch`）：
- 重新选一个运行中的 MC 进程（流程同上），写入新的 `bot_target.json`（`updatedAt` 变化）；
- 代理每 1.5 秒检查目标文件，发现变化会**自动重绑**：关闭旧 MCP 子进程 → 用新 pid 重新拉起 → 重置聊天基线（避免拿旧游戏的聊天 id 去比新游戏）→ 继续工作，**无需关闭代理**。日志会出现 `target changed -> ... re-binding` 与新的 `mcp connected`。
- 被调用的脚本/非交互环境下（stdin 非 TTY），有多个进程时自动沿用当前目标或唯一带桥接的进程，不会卡在输入。

> 注意：如果目标实例还没装 mcpfabric，`select_mc.mjs` 会直接拒绝；装好模组（对应 MC 版本的 jar 放进 `mods\`）并**重启那个游戏实例**进入世界后，桥接才会出现；代理会等它上线。游戏未开时也可以启动代理，它会一直等目标实例的桥接出现。

---

## 7. 配置详解

### 7.1 `llm_config.json`（DeepSeek，含密钥，勿外传）

```json
{
  "baseUrl": "https://api.deepseek.com",
  "model": "deepseek-flash",
  "apiKey": "sk-你的key"
}
```

- 模型列表可用 `GET https://api.deepseek.com/models` 查（当前返回 `deepseek-flash`、`deepseek-v4-pro`；旧的 `deepseek-chat`/`deepseek-reasoner` 已弃用并映射到 v4-flash）。
- 代码里固定 `thinking:{type:"disabled"}` 走非思考模式：快、省 token；若删掉该参数会先输出思考链且 content 可能为空。
- 价格参考：V4-Flash 输入 ¥1/百万 tokens（缓存命中 ¥0.02）、输出 ¥2/百万；日常游戏对话成本可忽略。
- **安全**：key 只在本地文件，不写日志/不进聊天；如果 key 曾在聊天记录/文档里明文出现过，建议去 platform.deepseek.com 重置后替换。

### 7.2 `config/mcpfabric.config.json`（小号实例内，见 `参考配置/`）

| 字段 | 值 | 说明 |
|---|---|---|
| `host` / `port` | `127.0.0.1` / `25599` | 仅本机监听，勿暴露外网 |
| `requireAuth` / `token` | `true` / 自动生成 | 别关；token 每次装 mod 自动生成，MCP 端自动发现 |
| `enablePlayerControl` | `true` | 允许控制本地玩家（移动/视角/交互） |
| `enableVision` | `true` | 允许截图/场景描述/周围感知 |
| `enableCommands` | `true` | **必须开**：客户端 `send_chat` 发 `/` 指令（`/tpa`、`/login`）需要它；远程服务器下服务端 `run_command` 仍不可用，不会额外放大权限 |
| `enableWorldWrite` | `false` | 远程服没装 mod，服务端改方块本来就不可用，关掉降风险 |
| `enableUiControl` / `enableMenuUiControl` / `enableDevTools` / `enableSupervisedControl` | `false` | 保持关闭 |
| `instanceName` | `"pcl-26.2-test"` | 桥接发现文件里的实例名 |
| `auditLog` | `true` | 模组自身审计日志 `logs/mcpfabric-audit.jsonl` |

> 改完配置需**重启游戏实例**才生效（模组启动时读取）。

### 7.3 `bot_agent.mjs` 顶部常量（改完重启代理生效）

| 常量 | 当前值 | 说明 |
|---|---|---|
| `TRIGGER` | `= SELF` | 唤醒词，直接等于小号账号名（改 `SELF` 即改唤醒词，无需单独配置） |
| `OWNER` | `"YourMainAccount"` | 主人账号（唯一能触发工具的人） |
| `SELF` | `"YourBotAccount"` | 小号账号（忽略自己的消息；同时作为公屏唤醒词） |
| `POLL_MS` | `1500` | 聊天轮询间隔 |
| `GLOBAL_COOLDOWN_MS` / `USER_COOLDOWN_MS` | `2000` / `12000` | 冷却 |
| `MAX_TOOL_ROUNDS` | `40` | 单次任务工具轮数上限（另有 200 秒总时限） |
| `TOOL_ALLOWLIST` | 41 个工具 | 见下；`wait`/`wait_navigation` 为脚本内置合成工具 |

**放行的 41 个工具**：读/观察 `get_status, list_capabilities, get_self, get_inventory, get_equipment, get_status_effects, get_recent_chat, send_chat, show_message, describe_scene, surroundings, observe, agent_brief, map_view, get_screen, close_screen, join_world, list_worlds`；移动 `set_movement, stop_movement, look, look_at, jump, navigate_to, navigation_status, stop_navigation`；交互 `break_block, place_block, place_block_at, use_item, attack_entity, use_entity, start_using_item, stop_using_item, drop_held_item, select_hotbar_slot, open_container, container_transfer, close_container, get_recipes, craft_item`。

**系统提示词里的关键行为规则**（在 `OWNER_SYS` / `GUEST_SYS`）：
1. 禁止空口承诺（不许说“我去找找/等我一下”然后停）；要么当场调工具做完，要么如实说没找到/需要指路。
2. 脚本侧兜底：若最终回复命中承诺句式（`isPromiseReply`），不发送，自动追加“你刚才说要做但没做，现在立刻调工具继续”，最多续 2 次，只发最终结果。
3. 翻箱子：先 `surroundings find=["chest","barrel","trapped_chest"]` 拿坐标、记着翻过的不重复开、物品 id 带命名空间（`minecraft:book`）。
4. **GUI 会挡住移动**：`open_container` 后必须 `close_container`/`close_screen` 再动；`navigate_to` 已内置等待（执行器会自动轮询 `nav.status` 直到到达/失败/超时，并返回最终坐标）；远距离报 `No path found within the search budget` 时拆成 40~60 格中转点。
5. 失焦暂停：若 `get_screen` 显示 `pause` 且关掉后立刻又弹回，别反复空试，直接告诉主人（根因与根治见 §9 坑 1）。
6. 公共服：不无故拆建筑、不打玩家、不刷屏、只拿主人明确要的东西。
7. 主世界/下界忽略 `shulker`（服务器市集用潜影贝当展示家具隐形基座，**非末地不计数**；末地才当正常生物）。
8. 玩家指令：`send_chat` 发 `/` 开头内容即以玩家身份执行（`/tpa` 等）；`list_capabilities` 里 `command:false` 只是服务端管理员工具 `run_command` 不可用，**不许因此说“没权限”**。
9. 发完 `send_chat` 就收尾，不要反复 `get_recent_chat` 轮询（会白烧轮次）。
10. 轮次/时间用完时如实汇报做到哪一步、剩什么没做。

### 7.4 `options.txt`

小号实例 `options.txt` 中 `pauseOnLostFocus:false`（改前建议备份 options.txt）。**别改回 true**，否则小号窗口失焦时自动弹暂停菜单，移动全失效。

---

## 8. 常见任务与推荐说法

| 想做的事 | 可以这样说 |
|---|---|
| 查询 | `bot 状态` / `bot 周围` / `bot 背包` |
| 寻路 | `bot 来 789 104 123342`（目标选旁边空气格；太远分段） |
| 找东西 | `bot 去别的箱子找找那本书` |
| 取放物品 | `bot 把快捷栏里的骨头和剑丢出来` |
| 耕种 | `bot 把这些胡萝卜收了，再补种回去` |
| 合成 | `bot 把金锭全部做成金块` |
| 发指令 | `bot 用 /tpa YourMainAccount 向我发起传送` |
| 闲聊 | `bot 跟大家打个招呼吧` |
| 非主人闲聊 | 任何玩家发含小号名字（SELF）的话（自动短回，不做动作） |

---

## 9. 已知坑与排障（都是 2026-12-31 当天实际踩过的）

| # | 现象 | 根因 | 解决 |
|---|---|---|---|
| 1 | “你来/过来”时卡住不动；bot 说“窗口没焦点/导航没动”，甚至不知道卡在暂停 GUI | 小号窗口失焦 + `options.txt` 的 `pauseOnLostFocus:true` → 游戏不断自动弹暂停菜单（实测 `close_screen` 0.6s 后又变回 `pause`），GUI 挡住移动输入；`set_movement`/`navigate_to` 都无效 | 改 `options.txt`：`pauseOnLostFocus:false` 并重启实例。之后失焦状态实测移动正常、`screen.get` 一直 `none`。提示词也加了“关了又弹就别空试、直接告诉主人” |
| 2 | 说“我去别的箱子那里看看”后没下文 | 旧逻辑一轮纯文本就结束；轮数上限低；模型口头承诺无兜底 | 提示词禁止空口承诺 + `isPromiseReply` 自动续办（最多 2 次）+ 轮数 12→40 + 200s 时限 |
| 3 | 收第一根胡萝卜就提示“工具调用次数用完” | 轮数 12 太少，且连续 6 轮 `navigation_status` 轮询等寻路 | 轮数 40；`navigate_to` 执行器内置等待；新增 `wait`/`wait_navigation`；提示词要求同轮批量调用、别轮询 |
| 4 | bot 说“没有权限，发不了 /tpa” | ① `send_chat` 被漏在 41 个白名单外（日志：`tool send_chat ... is not allowed`）；② 模型看到 `list_capabilities.command=false` 误判 | 白名单加入 `send_chat`/`show_message`；兼容 `content`→`message` 参数；提示词第 9 条解释“玩家指令用 send_chat 发 `/`，与 command:false 无关” |
| 5 | 开完箱子后走不动 | 箱子 GUI 还开着；`open_container` 后没 `close_container` | 提示词第 4 条；移动前先 `get_screen` |
| 6 | 远处导航报 `No path found within the search budget` | 寻路搜索预算有限（200 格外的目标） | 拆成 40~60 格中转点分几次走；或如实说太远 |
| 7 | 统计出“58/61 只潜影贝” | 服务器市集用潜影贝做展示家具的隐形基座（同坐标还叠着 `item_display`/`interaction`/`glow_item_frame`） | 规则：非末地所有 `shulker` 不计数；末地才当生物。`perception.entities` 单次最多返回 64 条（有 `total`/`truncated` 字段），要完整计数用未截断的小半径 |
| 8 | 之前测别的模组启动崩溃：`BaritoneDiagonalCornerToleranceMixin ... MovementDiagonal was not found` | `core_companion`（Core Companion）与 Baritone 冲突/残留 | 测本代理时把 `core_companion` 移出 `mods/`；本代理不需要 Baritone |
| 9 | 游戏窗口没焦点时 `set_movement` 好像没用 | 其实是 GUI（暂停菜单/箱子界面）挡着；无 GUI 时失焦也能动（实测 0.6s 走 1.07 格） | 同 #1/#5 |
| 10 | 重复 `fabric-language-kotlin` 包 | 同文件两个命名 | 保留 `...+kotlin.2.5.0.jar`，另一份已移到 `mods-backup\` |
| 11 | 代理“运行中”却突然显示未运行 | 后台任务被终止（关窗口/结束进程/宿主会话结束） | 直接双击 `start_bot.bat` 选 1 启动即可独立运行；用 `status` 确认 |

**排障入口**：`bot_agent.log`（每次触发、工具调用与结果、错误都在里面）；`node mc-bridge.mjs info.status` / `screen.get` / `chat.getRecent '{"limit":5}'` 可直接探桥；`start_bot.bat test` 做端到端自检。

---

## 10. 安全与合规注意

- **API key**：只在 `llm_config.json` 本地文件中；本压缩包**故意不含真实 key**。key 若曾泄露请立即重置。
- **桥接安全**：mcpfabric 桥只监听 `127.0.0.1` 且需 Bearer token；不要把 `host` 改成 `0.0.0.0`，不要在公网暴露。
- **账号与密码**：服务器登录密码没有写入任何文件/日志；重开游戏后需人工或脚本发 `/login`。不要把密码写进脚本。
- **公共服务器**：本代理会让 AI 真的动账号（走路、挖放、开箱、发指令）。只在主人明确授权时使用；不要在他人领地/商店乱动，遵守服务器规则。
- **权限最小化**：白名单已排除服务端管理类工具（远程服本来也不可用）；非主人玩家不能触发任何动作。
- **成本**：每次主人任务 1~40 轮 DeepSeek 调用；`deepseek-flash` 很便宜，但建议偶尔看一眼平台用量。

---

## 11. 交接检查清单

- [ ] `llm_config.json` 已填自己的 key（或复制模板后填写）
- [ ] `mods/` 有 `mcpfabric-1.5.0+26.2.jar` + 对应 26.2 的 Fabric API
- [ ] `config/mcpfabric.config.json`：`enableCommands:true`、`enableWorldWrite:false`、`enablePlayerControl:true`、`enableVision:true`
- [ ] `options.txt`：`pauseOnLostFocus:false`
- [ ] `npx -y mcpfabric-mcp-server` 至少跑过一次（缓存存在）
- [ ] 小号已进服务器并 `/login` 成功（能正常移动、聊天）
- [ ] 双击 `start_bot.bat` → 选 4 自检通过 → 选 1 启动
- [ ] 游戏里 `YourBotAccount 在吗` / `YourBotAccount 状态`（叫小号名字）能收到 `YourBotAccount:` 回复

---

*文档结束。如需调整主人账号/小号账号（唤醒词随 `SELF` 自动变化）、工具白名单、轮次上限，改 `bot_agent.mjs` 顶部常量或 `OWNER_SYS` 后重启代理即可。*
