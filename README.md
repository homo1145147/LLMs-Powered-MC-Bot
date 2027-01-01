# bot — 让 AI 通过 MCP 在 Minecraft 里当玩家

> 一个运行在本机的 Minecraft AI 代理：监听游戏聊天 → DeepSeek 通过 **MCP** 调用游戏工具（观察 / 移动 / 挖掘 / 放置 / 开箱 / 合成 / 发指令）→ 用一句话把结果发回公屏。

在 Minecraft Java **26.2 + Fabric 0.20.1** 上实测通过（理论上适用于 mcpfabric 支持的 1.21.1+ 各版本，需对应版本的 jar 与客户端环境）。

---

## ✨ 特性

- **聊天即入口**：公屏里叫到小号账号名（`SELF` 字段，即唤醒词）或私聊小号即响应，无需额外界面
- **真·MCP 工具调用**：基于 [`mcpfabric`](https://modrinth.com/mod/mcpfabric)（客户端 mod + `mcpfabric-mcp-server`），模型可调用 40+ 个游戏工具
- **只装客户端**：mod 放客户端 `mods/` 即可，**服务器不用装任何东西**（远程服务器上仅服务端管理类工具不可用）
- **分级权限**：主人（`OWNER`）可让它做任何事；其他玩家只能触发 ≤20 字闲聊，**不给任何工具**
- **主人专属动作**：移动、挖放、攻击、容器、合成等交互只认主人消息
- **省轮次设计**：`navigate_to` 内置等待、`wait`/`wait_navigation` 合成工具、独立调用可同轮批量执行
- **不摆烂**：系统提示禁止“我去找找”式空口承诺，脚本侧还有自动续办兜底
- **一键启动**：`start_bot.bat` 菜单式控制台（启动 / 停止 / 日志 / 自检 / 状态 / 切换进程）
- **自动找游戏**：启动时自动枚举运行中的 MC 进程（显示 `userName` + `pid` + 实例目录），多进程让你选、无进程让你填版本文件夹；若实例 `mods/` 里没装 `mcpfabric`，**拒绝搭建桥接**并提示去安装（本仓库不分发模组）
- **不关代理切进程**：运行中菜单 6 / `start_bot.bat switch` 可切换到另一个 MC 实例，代理自动重绑 MCP 桥接并重置聊天基线
- **零依赖可选的离线包**：支持把便携 Node 与 MCP 依赖放进 `runtime/`（本仓库不包含，见 `.gitignore`）

---

## 🧠 工作原理

```
玩家在游戏里叫小号名字："YourBotAccount 帮我找本书"
        │
        ▼
bot 账号的 Minecraft 客户端（Fabric + mcpfabric mod）
        │  本地 HTTP 桥：127.0.0.1:25599（Bearer token，仅本机）
        ▼
mcpfabric-mcp-server（MCP stdio，146 个工具；代理按白名单放行 41 个）
        ▲
        │  tools/call
bot_agent.mjs（本仓库核心）
  ├─ 每 1.5s 轮询 chat.getRecent，识别唤醒词（小号账号名 SELF）与发送者
  ├─ 调 DeepSeek API（OpenAI 兼容 function calling，deepseek-flash 非思考模式）
  ├─ 最多 40 轮工具调用 / 200 秒；口头承诺自动续办
  └─ 用 chat.send 把最终回复/指令发回游戏
        ▲
        ▼
DeepSeek API（https://api.deepseek.com）
```

---

## 📋 环境要求

| 项 | 要求 |
|---|---|
| 操作系统 | Windows 10/11（`start_bot.bat` 为批处理；其他系统可 `node bot_agent.mjs`） |
| Minecraft | Java 版，Fabric Loader ≥ 0.19.5（26.2 用 0.20.1）+ 对应版本 Java |
| 客户端 mod | `mcpfabric` 对应 MC 版本的 jar（26.2 用 `mcpfabric-1.5.0+26.2.jar`）+ 对应版本 Fabric API |
| Node.js | ≥ 22.16（需 `fetch`、`AbortSignal.timeout`、`node:sqlite`） |
| MCP 服务端 | `mcpfabric-mcp-server`（首次 `npx -y mcpfabric-mcp-server` 联网缓存即可） |
| 模型 API | DeepSeek（或其他 OpenAI 兼容接口），需 API Key |

> 本仓库不包含任何 API Key、token、账号或服务器信息；`llm_config.json`、日志、运行时文件均已在 `.gitignore` 中忽略。

---

## 🚀 快速开始

1. **安装 MC 客户端环境**
   - 装好 Fabric 及对应版本的 `mcpfabric`、Fabric API；
   - 启动一次游戏，生成 `config/mcpfabric.config.json`，参考 `参考配置/mcpfabric.config.json` 修改：
     - `enablePlayerControl: true`、`enableVision: true`、`enableCommands: true`、`enableWorldWrite: false`
     - `host` 保持 `127.0.0.1`、`requireAuth: true`
   - 在 `options.txt` 里把 **`pauseOnLostFocus` 设为 `false`**（否则窗口失焦会自动弹暂停菜单，移动全部失效——见踩坑 #1）
2. **缓存 MCP 服务端**：`npx -y mcpfabric-mcp-server`（或把 `node_modules` 放到 `runtime/mcp/` 下离线使用）
3. **填配置**：复制 `llm_config.example.json` → `llm_config.json`，填入你的 DeepSeek Key：
   ```json
   { "baseUrl": "https://api.deepseek.com", "model": "deepseek-flash", "apiKey": "sk-你的key" }
   ```
4. **账号（OWNER / SELF）**：首次双击 `start_bot.bat` 时，如果 `bot_agent.mjs` 里的 `OWNER` / `SELF` 为空或是占位符（如 `YourMainAccount` / `YourBotAccount`），控制台会在菜单前**强制要求输入**这两个账号并自动写入（同时替换系统提示词里的占位名）。之后可随时在菜单选 `7` 或运行 `start_bot.bat ids` 修改。**唤醒词自动跟随 `SELF`**（即小号的游戏 ID），不用单独配置：
   ```js
   const OWNER = "YourMainAccount";    // 主人账号（唯一能触发工具）
   const SELF  = "YourBotAccount";     // 代理操控的小号账号，也是公屏唤醒词
   const TRIGGER = SELF;               // 唤醒词 = SELF，在聊天里叫到这个 ID 即触发
   ```
5. **启动代理**：双击 `start_bot.bat` → 选 `4` 自检 → 选 `1` 启动（会先自动搜索并选择 MC 进程：多进程时按 `userName`/`pid` 选，没进程时输入版本文件夹；若该实例 `mods/` 没装 `mcpfabric` 会拒绝并提示去安装）。窗口开着 = 在跑。
   - 运行中切换桥接进程：菜单 `6` 或 `start_bot.bat switch`（代理不关闭，约 2 秒内自动重绑）
6. **游戏里测试**：用主人账号发 `YourBotAccount 在吗` / `YourBotAccount 状态`（把 `YourBotAccount` 换成你填的 SELF 账号名），2 秒内会看到小号回复

更详细的部署、配置字段、行为规则、排障见 **[docs/HANDOVER.md](docs/HANDOVER.md)**。

---

## 💬 使用示例（主人账号）

| 说法 | 代理会做什么 |
|---|---|
| `YourBotAccount 在吗` / `YourBotAccount 状态` / `YourBotAccount 周围` / `YourBotAccount 背包` | 调工具查询后回答 |
| `YourBotAccount 来 789 104 123342` | `navigate_to` 寻路（远了自动拆段） |
| `YourBotAccount 去别的箱子找找那本书` | 找箱子 → 开箱 → 取物，找不到如实汇报 |
| `YourBotAccount 把快捷栏里的骨头和剑丢出来` | 切换槽位 + 丢弃 |
| `YourBotAccount 把这些胡萝卜收了，再补种回去` | 破坏 + 切换种子 + 放置 |
| `YourBotAccount 把金锭全部做成金块` | 查配方 + `craft_item` |
| `YourBotAccount 用 /tpa YourMainAccount 向我发起传送` | `send_chat` 发 `/` 指令（以玩家身份执行） |
| `YourBotAccount 跟大家打个招呼吧` | 纯聊天，≤60 字口语回复 |

（以上 `YourBotAccount` 均指 `SELF` 里填的小号账号名，也就是唤醒词。）

- 私聊 `/msg <小号> 在吗` 直接触发（私聊是发给小号本人的，不用再叫名字），并自动用 `/msg` 回你
- 其他玩家发含小号名字的公屏消息：仅 ≤20 字闲聊回复，**不会**执行任何动作
- 冷却：全局 2s；每个非主人玩家 12s；忽略自己发出的消息

---

## 🔐 权限与安全

- **桥接只监听 `127.0.0.1` 并要求 Bearer token**，不要把 `host` 改成 `0.0.0.0` 暴露到公网
- 工具白名单默认只放行玩家级能力，**不包含**服务端管理类工具（`run_command`、`set_block` 等）
- `enableCommands: true` 仅用于客户端以玩家身份发 `/` 指令（如 `/tpa`、`/login`），不是服务端 OP
- API Key 只保存在本地 `llm_config.json`，不写日志；如果 key 曾泄露请立即重置
- 登录密码不写入任何文件；重开游戏后请人工发送 `/login`（或由可信脚本处理）
- 公共服务器上请遵守服务器规则：不要滥用挖放/开箱/攻击能力，后果由使用者自行承担

---

## ⚠️ 已知坑（摘要）

1. **失焦暂停**：`options.txt` 的 `pauseOnLostFocus:true` 会让小号窗口失焦时不断弹暂停菜单，导致移动无效 → 设为 `false`
2. **GUI 挡移动**：`open_container` 后先 `close_container`/`close_screen` 再移动
3. **远距离导航**：报 `No path found within the search budget` 时把目标拆成 40~60 格中转点
4. **潜影贝家具**：部分服务器用潜影贝作展示实体隐形基座；主世界/下界请忽略它们，末地才算正常生物
5. **`send_chat` 发指令**：`list_capabilities` 里 `command:false` 只是服务端管理工具不可用，玩家指令照常可用
6. 完整 11 条排障见 [docs/HANDOVER.md](docs/HANDOVER.md) §9

---

## 📁 目录结构

```
bot-agent-public/
├── README.md
├── .gitignore
├── bot_agent.mjs          # 代理主程序（守聊天 + DeepSeek 工具循环 + 回话）
├── select_mc.mjs           # 选择/切换要桥接的 MC 进程；检查实例是否装了 mcpfabric（没装则拒绝并提示）
├── bot_ids.mjs            # 读取/校验/写入 bot_agent.mjs 的 OWNER、SELF（供 bat 首次配置与菜单 7 使用）
├── start_bot.bat          # Windows 一键控制台（GBK 编码）
├── llm_config.example.json # DeepSeek 配置模板
├── mc-bridge.mjs           # 桥接调试小工具
├── docs/
│   └── HANDOVER.md         # 交接 / 详细文档（含多实例切换说明 §6.4）
└── 参考配置/
    ├── mcpfabric.config.json   # 模组配置参考（已脱敏）
    └── mods-清单.txt           # 需要的客户端 mod
```

---

## 📚 依赖与致谢

- [mcpfabric](https://modrinth.com/mod/mcpfabric)（MIT）— 在游戏内提供 MCP 工具桥接
- [DeepSeek API](https://platform.deepseek.com) — 模型与 function calling
- [Fabric](https://fabricmc.net) — 模组加载器

---

## License

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE-MITNC)

本项目同时适用 **MIT** 与 **MITNC-1.1**（整活叠加，两者一起生效）：

- [MIT License](LICENSE)：普通 MIT，所有人都可免费使用、修改、分发、商用；
- [MIT + No Capture License 1.1（MITNC-1.1）](LICENSE-MITNC)：在 MIT 基础上叠加“不向 Excluded Party 授权”的排除条款，针对一边拿公开内容训练、一边限制公众研究的 AI 实验室（`NC` = **No Capture**，不是 NonCommercial；普通商用、二改、转卖仍然随便）。

两者同时生效：普通用户和项目照常享有 MIT 授予的全部权利，同时对 MITNC-1.1 定义的排除对象不授予任何权利（含文本与数据挖掘权）。严格法务上 MITNC-1.1 属于 source-available、和 OSI 开源定义存在冲突，这里只是整活叠加；如果要纯 OSI 合规使用，请只按 MIT 那份理解。

> 如果随包分发 `runtime/mcp/`（含 `mcpfabric-mcp-server`），请保留其自带的 MIT 许可声明。
