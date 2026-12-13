# Hachimi Wake

面向 **Google Antigravity** 的本地三层长期记忆插件（原始事件 → 观察条目 → 反思锚点），内置 MCP 工具、Antigravity 生命周期钩子、侧边栏面板（Aux Pane）以及 **macOS 原生毛玻璃桌面悬浮胶囊状态条**。

> 如果你使用的是 **Claude Code**，请切换到本仓库的 **`main` 分支**：[iiichika/clawd-wake (`main`)](https://github.com/iiichika/clawd-wake/tree/main)。两个分支代码与本地数据目录（`~/.hachimi-memory` / `~/.clawd-memory`）完全隔离，互不干扰。

## 核心能力

- **三层记忆架构**：
  1. **原始事件层（Events）**：通过 Antigravity `Stop` 钩子自动从 `transcript.jsonl` 归档每轮对话。
  2. **观察条目层（Entries）**：按主题与显著性自动巩固、索引、支持时间/实体/关键词检索与沉档。
  3. **反思锚点层（Anchors）**：长期结论、偏好、承诺与雷点落盘为独立 Markdown 锚点并同步到 `MEMORY.md`。
- **开场自动唤醒**：`SessionStart` / `PreInvocation` 钩子自动注入紧凑的「醒来卡」，跨会话无缝衔接上下文。
- **15 个 MCP 工具**：`mem_recall`、`mem_open`、`mem_remember`、`mem_forget`、`mem_state`、`mem_status`、`mem_sync`、`mem_consolidate`、`mem_sink`、`mem_bar` 以及 `skill_*` 技能库管理。
- **双视图状态条**：
  - **Antigravity 侧边栏（Aux Pane）**：内置 `sidecars/wake_bar` 实时卡片，显示锚点数、条目数、正在做与未闭合待办。
  - **macOS 原生桌面悬浮胶囊**：Swift + AppKit 毛玻璃置顶胶囊，实时轮询 `~/.hachimi-memory/memory.db`，可拖拽、展开详情、记忆位置。

## 悬浮胶囊关了之后怎么重新打开？

点击悬浮胶囊上的 `×` 按钮**不会杀掉进程**，只是把胶囊收起到 macOS 顶部菜单栏，随时可以用任意一种方式唤回：

1. **顶部菜单栏图标**：点击屏幕右上角菜单栏里的 **猫耳四芒星图标** → 选择 **「显示悬浮胶囊」**（也可在这里重置位置、展开详情或彻底退出）。
2. **全局快捷键**：在任意应用下直接按 **`⌘ + Shift + H`** 一键切换悬浮胶囊显示/隐藏（无需辅助功能权限）。
3. **直接跟 Antigravity 说话**：在聊天里说「把悬浮状态条打开」或「重置胶囊位置」，Agent 会调用 `mem_bar` 工具立刻唤回。
4. **Antigravity 侧边栏**：打开 Hachimi Wake 侧边栏面板，点击 **「显示 / 隐藏桌面胶囊」** 或 **「重置位置」**。
5. **命令行**：
   ```bash
   ~/.gemini/config/plugins/hachimi-wake/scripts/run-node.sh \
     ~/.gemini/config/plugins/hachimi-wake/src/cli.mjs bar show
   ```
   支持子命令：`status`、`start`、`show`、`hide`、`toggle`、`reset`、`quit`。

## 安装

要求：**Node.js ≥ 24**（使用内置 `node:sqlite`），macOS 悬浮胶囊需要 Xcode Command Line Tools（`/usr/bin/swiftc`）。

```bash
git clone -b antigravity https://github.com/iiichika/clawd-wake.git hachimi-wake
cd hachimi-wake
./install.sh
```

默认安装路径：
- 插件目录：`~/.gemini/config/plugins/hachimi-wake`
- 记忆数据：`~/.hachimi-memory`（权限 `700`/`600`，可通过环境变量 `HACHIMI_MEMORY_HOME` 自定义）

## 测试

```bash
npm test
```

## License

MIT
