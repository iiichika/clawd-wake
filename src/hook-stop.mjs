#!/usr/bin/env node
// Stop hook：把这一轮最后一条助手文本记进事件层；同一段文本不重复记。
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { openDb, getState, setState } from './db.mjs'
import { dataRoot } from './paths.mjs'
import { appendEvent } from './store.mjs'
import { parseJson, readStdin } from './stdin.mjs'

function lastAssistantText(file) {
  try {
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      let o
      try { o = JSON.parse(lines[i]) } catch { continue }
      const msg = o.message || o
      if (o.type !== 'assistant' && msg.role !== 'assistant') continue
      const content = msg.content
      if (typeof content === 'string') return content
      if (Array.isArray(content)) return content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n')
    }
  } catch { /* ignore */ }
  return ''
}

try {
  const input = parseJson(await readStdin())
  const session = String(input.session_id || 'unknown')
  // 官方字段优先：transcript 是异步落盘的，Stop 触发时可能还没有最后一条
  const text = String(input.last_assistant_message || lastAssistantText(String(input.transcript_path || ''))).trim()
  if (text) {
    const { db, cfg } = openDb(dataRoot())
    const hash = createHash('sha256').update(text).digest('hex').slice(0, 16)
    if (getState(db, `last-assistant:${session}`) !== hash) {
      appendEvent(db, { device: cfg.device, session, role: 'assistant', text: text.slice(0, 4000), meta: { source: 'Stop' } })
      setState(db, `last-assistant:${session}`, hash)
    }
  }
} catch {
  /* 静默 */
}
process.exit(0)
