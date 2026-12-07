#!/usr/bin/env bash
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA="${CLAWD_MEMORY_HOME:-$HOME/.clawd-memory}"

if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
  if [ "$NODE_MAJOR" -lt 24 ]; then
    echo "警告：Clawd Wake 需要 Node.js ≥ 24（当前 $(node --version)），内置 node:sqlite 才能直接使用。"
  fi
else
  echo "警告：没有找到 node，请先安装 Node.js ≥ 24。"
fi

mkdir -p "$DATA"
if [ ! -f "$DATA/config.json" ]; then
  printf '{\n  "name": "Clawd",\n  "mainFile": "MEMORY.md",\n  "anchorsDir": "anchors",\n  "mirrorDir": ""\n}\n' > "$DATA/config.json"
  chmod 600 "$DATA/config.json"
  echo "已写入 $DATA/config.json"
fi
if [ ! -f "$DATA/persona.md" ]; then
  cp "$HERE/persona/persona.md" "$DATA/persona.md"
  chmod 600 "$DATA/persona.md"
  echo "已写入 $DATA/persona.md"
fi

echo "数据目录：$DATA"

if command -v claude >/dev/null 2>&1; then
  echo "注册本地插件市场…"
  claude plugin marketplace add "$HERE" 2>/dev/null || true
  echo "安装插件…"
  claude plugin install clawd-wake@clawd-wake --scope user 2>/dev/null || true
  echo "完成。重启 Claude Code 后生效。"
else
  echo "没找到 claude 命令。手动安装："
  echo "  1) 在 Claude Code 里运行 /plugin marketplace add $HERE"
  echo "  2) 运行 /plugin install clawd-wake@clawd-wake"
fi
