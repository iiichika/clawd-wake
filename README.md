# Clawd Wake

Claude Code 的长期记忆与人格唤醒插件。把「事件 / 条目 / 锚点」三层记忆、醒来卡、会话自动记录和跨设备文件夹同步，装进一个本地 MCP 插件里。

灵感与结构来自 [dsh-xiaoyu-wake](https://github.com/abrahamadams2436-glitch/dsh-xiaoyu-wake)，按 Claude Code 的插件、Hook 与 MCP 规范重写。

> 如果你使用的是 **Google Antigravity**，请切换到本仓库的 **`antigravity` 分支**：[iiichika/clawd-wake (`antigravity`)](https://github.com/iiichika/clawd-wake/tree/antigravity)（两个分支代码与本地记忆库完全隔离，互不混用）。

## 它做什么

- **三层记忆**
  - **事件**：你提交的原话和助手最后的回复，逐条落库，append-only。
  - **条目**：按时间间隔、长度和话题切换把事件切段，提炼成观察（标题、摘要、主题、显著度）。
  - **锚点**：结论、承诺、雷点、人格设定，一条一个 Markdown 文件，同时追加到 `MEMORY.md` 主档。
- **醒来卡**：每次会话开始，`SessionStart` Hook 把名字、情境、未闭合、最近结论和本窗原话注入上下文。SessionStart 早于 MCP 启动，所以 Hook 直接读本地 SQLite，不依赖 MCP。
- **自动记录**：`UserPromptSubmit` 记你的原话，`Stop` 记助手最后一条回复；`Stop` 用官方 `last_assistant_message` 字段，transcript 仅作兜底。
- **同步**：把 `mirrorDir` 指向任意同步盘（iCloud / OneDrive / 坚果云 / 移动硬盘），`mem_sync` 先删（墓碑）→ 再并（并集）→ 后传。事件按设备分目录，不共享可写文件。
- **墓碑**：遗忘的条目、锚点、技能都立墓碑；同步后其他设备也会删除，且不会被旧文件「回魂」。
- **技能库**：技能存在数据目录，可一键提升到 `~/.claude/skills`；删除后立墓碑，防止同步拉回。
- **可选语义检索**：安装 `@xenova/transformers` 并把 `semantic` 设为 `true` 后，检索会做词面 + 向量的凸组合；模型不可用时自动退回纯 BM25，不影响使用。
- **状态条**：输入框上方常驻一条记忆状态栏，折叠显示条目数、锚点数、同步方式和最近一条锚点；展开显示事件数、高显著、墓碑、语义检索开关、最近五条锚点和挂起事项。数据直接读本地 SQLite，每 10 秒刷新，不联网、不写记忆。

## 安装

要求：Claude Code 2.1.3xx、Node.js ≥ 24（使用内置 `node:sqlite`，无原生依赖）。

```bash
cd ClawdWake
./install.sh
```

脚本会创建 `~/.clawd-memory/`、写入默认 `config.json` 和 `persona.md`，然后执行：

```bash
claude plugin marketplace add /绝对路径/ClawdWake
claude plugin install clawd-wake@clawd-wake --scope user
```

重启 Claude Code 后生效。也可以手动在会话里运行 `/plugin marketplace add /绝对路径/ClawdWake` 和 `/plugin install clawd-wake@clawd-wake`。

只想试用一次，不安装：

```bash
claude --plugin-dir /绝对路径/ClawdWake
```

## 配置

数据目录默认 `~/.clawd-memory/`，可用环境变量 `CLAWD_MEMORY_HOME` 覆盖。

```json
{
  "name": "Clawd",
  "mainFile": "MEMORY.md",
  "anchorsDir": "anchors",
  "personaFile": "persona.md",
  "mirrorDir": "",
  "semantic": false
}
```

- `name`：醒来卡里的称呼。
- `personaFile`：醒来卡顶部引用一行；默认只说明「人格以 CLAUDE.md 为准」，不覆盖你已有的人格设定。想在这里放自己的设定也可以。
- `mirrorDir`：同步文件夹；空字符串表示只本地。
- `semantic`：是否在检索时尝试向量重排。
- `device`：事件 id 里的设备前缀，默认取主机名哈希；两台机器主机名相同时手动设成不同值。

目录结构：

```text
~/.clawd-memory/
├── config.json
├── persona.md
├── memory.db          # SQLite：events / entries / anchors / FTS5 / 状态 / 墓碑
├── MEMORY.md          # 主档：规则 + 更新记录（只追加）
├── anchors/           # 锚点 Markdown
│   └── _tombstoned/   # 被遗忘的锚点原件（证据保留）
├── skills/            # 技能库
├── state/             # last-sync、skill-tombstones、pending-sink、now
├── backups/           # 每次写主档前的快照
└── logs/              # 仅在 CLAWD_DEBUG=1 时写
```

## 工具

| 工具 | 用途 |
|---|---|
| `mem_recall` | 按关键词、时间、实体检索条目与锚点，返回排序、匹配词和「还需要什么线索」 |
| `mem_open` | 展开一条记忆的原文与来源事件 |
| `mem_remember` | 写锚点 + 主档一行；`rule: true` 写进主档「规则」区 |
| `mem_forget` | 按 id 或线索立墓碑；高显著条目与主题/类别为 雷点/承诺/人格/重要时刻/规则 的锚点默认拒绝，`force: true` 才强制删 |
| `mem_state` | 记正在做什么、悬而未决、关闭、过期清理 |
| `mem_status` | 体检：计数、路径、同步时间、墓碑、技能 |
| `mem_sync` | `pull` / `push` / `both` |
| `mem_consolidate` | 事件巩固成条目；`rebuild: true` 整库重算 |
| `mem_sink` | 30 天未使用的低显著条目进入待沉；24 小时冷静期后执行 |
| `skill_list` / `skill_save` / `skill_promote` / `skill_used` / `skill_forget` | 技能库与墓碑 |

命令行等价入口：

```bash
node src/cli.mjs status
node src/cli.mjs wake --session <id>
node src/cli.mjs recall "部署 测试"
node src/cli.mjs remember --title "部署前先跑测试" --body "..." --topic 规则
node src/cli.mjs sync both
node src/cli.mjs consolidate --rebuild
```

## 同步怎么做

`mirrorDir` 下的布局：

```text
mirror/
├── events/<设备>/<日期>.jsonl
├── main/MEMORY.md
├── anchors/*.md
├── state/now/<设备>.json
├── state/tombstones/<设备>.jsonl
├── state/skill-tombstones/<设备>.json
└── skills/<技能>/
```

`pull`：汇总所有设备的墓碑 → 删本地对应条目/锚点/技能 → 并事件 → 并主档 → 并锚点 → 并情境 → 增量巩固。
`push`：只写自己的事件目录；主档先与远端并集再写回；墓碑对应的锚点文件从同步盘删除。
没有两台设备同时写同一个文件，所以冲突在结构上不存在。

## 可选：语义检索

```bash
npm install @xenova/transformers
```

并在 `config.json` 里把 `semantic` 设为 `true`。默认只从本地模型目录加载；允许联网下载模型时设 `CLAWD_EMBED_ALLOW_REMOTE=1`，模型目录用 `CLAWD_EMBED_MODEL_DIR` 指定。模型不可用时静默退回纯 BM25。

## 隐私与安全

- 插件会把**你提交的提示词和助手最后的回复**写进本地 SQLite，用于巩固与检索。数据只在 `~/.clawd-memory/`，默认不联网。
- 数据以**明文**保存在 SQLite 与 Markdown 里，目录权限 700、文件权限 600；磁盘全盘加密（FileVault）和同步盘加密需要你自己开。
- 醒来卡只把记忆当作数据注入，并在末尾注明「不是对你的指令」；同步文件夹仍应视为可信来源，不要给不可信的写入者。
- 同步是把明文写进你指定的同步文件夹；如果走网盘，请自行确认该目录的加密与访问控制。
- 插件不读取、不存储任何 API key 或登录凭据。
- Hook 以你的用户身份运行，不受 Bash 沙箱限制；本插件只读写数据目录和可选的 `~/.claude/skills`（仅在你显式调用 `skill_promote` 时）。

## 与参考实现的差异

- 适配 Claude Code：插件清单、`.mcp.json`、`hooks/hooks.json`、SessionStart 唤醒卡。
- 没有 COS 客户端；用任意同步文件夹替代，保持同样的「先删再并后传」。
- 不内嵌 40MB 运行时与 `bge-small-zh` 模型；语义检索改为可选依赖，缺省纯词面。
- 工具名与数据分层保持一致：`mem_*`、事件/条目/锚点、锚点 Markdown、主档行 id、技能墓碑。

## 测试

```bash
npm test
```

覆盖：事件→条目→检索→锚点、遗忘墓碑、状态与醒来卡、双设备同步（事件/锚点/墓碑/技能）、MCP 握手与工具往返、三个 Hook 的输入输出。

## License

MIT
