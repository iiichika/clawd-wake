#!/usr/bin/env node
// SessionStart hook：把醒来卡注入上下文。任何失败都静默退出，绝不挡会话。
import { openDb } from './db.mjs'
import { dataRoot } from './paths.mjs'
import { consolidate } from './consolidate.mjs'
import { renderCard } from './card.mjs'
import { parseJson, readStdin } from './stdin.mjs'

try {
  const input = parseJson(await readStdin())
  const { db, cfg } = openDb(dataRoot())
  consolidate(db)
  const card = renderCard(db, cfg, { session: String(input.session_id || '') })
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: card,
    },
  }))
} catch {
  process.exit(0)
}
