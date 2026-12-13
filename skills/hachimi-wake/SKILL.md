---
name: hachimi-wake
description: 使用 Hachimi Wake 的三层长期记忆：回忆、落锚点、记状态、同步与控制桌面悬浮记忆胶囊。凡是要回忆过去、记住结论、跟踪悬而未决的事，或重新打开/隐藏桌面悬浮状态条，先用它。
---

# Hachimi Wake 长期记忆

Hachimi Wake 是面向 Google Antigravity 的本地三层长期记忆插件（默认存放在 `~/.hachimi-memory`），不依赖外网、不混用其他 AI 的记忆库。

## 核心工具

- **回忆过去**：`mem_recall` 按关键词/时间/实体检索条目与锚点；需要原文上下文时调 `mem_open`。
- **落长期锚点**：`mem_remember` 记录重要结论、承诺、偏好与雷点（`rule: true` 可写入主档规则区）。
- **跟进当下**：`mem_state` 记录 `doing`（正在做的事）、`open`（悬而未决）和 `close`（办完关闭）。
- **体检与同步**：`mem_status` 查看事件/条目/锚点数与路径；`mem_sync` 跨设备文件夹同步；`mem_consolidate` 巩固条目；`mem_sink` 沉档陈旧低显著条目；`mem_forget` 立墓碑遗忘。
- **桌面悬浮胶囊**：`mem_bar` 控制 macOS 桌面毛玻璃悬浮状态条（`action: "show" | "hide" | "toggle" | "reset" | "status" | "quit"`）。用户问“状态条关了怎么重新打开”或让你打开/重置悬浮条时，直接调 `mem_bar(action: "show")` 或 `mem_bar(action: "reset")`。
