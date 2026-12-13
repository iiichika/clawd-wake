#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
DEST="${HACHIMI_PLUGIN_DIR:-$HOME/.gemini/config/plugins/hachimi-wake}"
DATA="${HACHIMI_MEMORY_HOME:-$HOME/.hachimi-memory}"

mkdir -p "$DEST" "$DATA/bin" "$DATA/state" "$DATA/anchors" "$DATA/backups" "$DATA/skills" "$DATA/logs"
chmod 700 "$DATA" "$DATA/bin" "$DATA/state" "$DATA/anchors" "$DATA/backups" "$DATA/skills" "$DATA/logs" 2>/dev/null || true

# 同步插件文件到 Antigravity 插件目录
rsync -a --delete \
  --exclude '.git' \
  --exclude 'node_modules' \
  --exclude '.DS_Store' \
  "$ROOT/" "$DEST/"

chmod +x "$DEST/scripts/run-node.sh" "$DEST/src/cli.mjs" "$DEST/src/mcp.mjs" "$DEST/src/hook-agy.mjs" "$DEST/install.sh"

# macOS：编译原生毛玻璃悬浮胶囊 + 菜单栏常驻助手（支持全局快捷键 ⌘⇧H）
if [ "$(uname -s)" = "Darwin" ] && [ -x /usr/bin/swiftc ]; then
  /usr/bin/swiftc -O -lsqlite3 -framework Carbon \
    "$DEST/macos/WakeFloatingBar.swift" \
    -o "$DATA/bin/wake-floating-bar"
  chmod 700 "$DATA/bin/wake-floating-bar"
  echo "✓ 已编译 macOS 悬浮记忆胶囊：$DATA/bin/wake-floating-bar"
fi

echo "✓ Hachimi Wake 已安装到 ${DEST}"
echo "✓ 记忆数据目录：${DATA}"
echo "提示：重启或重载 Antigravity 插件即可生效；macOS 悬浮胶囊可用顶部菜单栏星标或 ⌘⇧H 随时显隐。"
