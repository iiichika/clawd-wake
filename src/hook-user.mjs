#!/usr/bin/env node
// UserPromptSubmit hook：记录他说的原话（事件层）。静默，不打断会话。
import { openDb } from './db.mjs'
import { dataRoot } from './paths.mjs'
import { isInjected } from './rules.mjs'
import { appendEvent } from './store.mjs'
import { parseJson, readStdin } from './stdin.mjs'

try {
  const input = parseJson(await readStdin())
  const text = String(input.prompt || '').trim()
  const session = String(input.session_id || 'unknown')
  if (text && !isInjected(text) && !/^\/[a-z0-9-]+$/.test(text)) {
    const { db, cfg } = openDb(dataRoot())
    appendEvent(db, {
      device: cfg.device,
      session,
      role: 'user',
      text,
      meta: { cwd: input.cwd || '', source: 'UserPromptSubmit' },
    })
  }
} catch {
  /* 静默 */
}
process.exit(0)
