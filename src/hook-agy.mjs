#!/usr/bin/env node
// Antigravity 原生生命周期钩子：
// - SessionStart：巩固事件、注入醒来卡，并按偏好自动拉起 macOS 桌面悬浮状态条
// - PreInvocation（invocationNum === 0）：记录用户原话；若旧会话重启续聊未触发 SessionStart，兜底唤醒一次
// - Stop：从 transcript.jsonl（截断时回读 transcript_full.jsonl）提取本轮助手回复写入事件层
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { openDb, getState, setState } from './db.mjs'
import { dataRoot } from './paths.mjs'
import { consolidate } from './consolidate.mjs'
import { renderCard } from './card.mjs'
import { isInjected } from './rules.mjs'
import { appendEvent } from './store.mjs'
import { parseJson, readStdin } from './stdin.mjs'
import { autoStartBarIfEnabled } from './floating-bar.mjs'

process.env.WAKE_HOST = process.env.WAKE_HOST || 'antigravity'

const WOKE_TTL_MS = 6 * 3600 * 1000

function sleepMs(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch { /* ignore */ }
}

function cleanUserText(raw) {
  let s = String(raw || '').trim()
  if (!s) return ''
  const m = s.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/)
  if (m) s = m[1].trim()
  s = s.replace(/<ADDITIONAL_METADATA>[\s\S]*$/i, '').trim()
  s = s.replace(/The following is a <SYSTEM_MESSAGE>[\s\S]*$/i, '').trim()
  return s
}

function readJsonLines(file) {
  if (!file || !existsSync(file)) return []
  try {
    return readFileSync(file, 'utf8').split('\n').filter(Boolean)
  } catch {
    return []
  }
}

function lastUserFromTranscript(file) {
  const lines = readJsonLines(file)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let o
    try { o = JSON.parse(lines[i]) } catch { continue }
    if (o && (o.type === 'USER_INPUT' || o.source === 'USER_EXPLICIT' || o.type === 'user')) {
      if (Array.isArray(o.truncated_fields) && o.truncated_fields.includes('content')) {
        const fullFile = file.replace(/transcript\.jsonl$/, 'transcript_full.jsonl')
        const fullLines = readJsonLines(fullFile)
        const match = fullLines.map((l) => { try { return JSON.parse(l) } catch { return null } })
          .find((x) => x && x.step_index === o.step_index)
        if (match && typeof match.content === 'string') return cleanUserText(match.content)
      }
      return cleanUserText(o.content)
    }
  }
  return ''
}

function scanLastAssistant(file) {
  const lines = readJsonLines(file)
  if (!lines.length) return { found: '', pendingFlush: false }
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let o
    try { o = JSON.parse(lines[i]) } catch { continue }
    if (!o) continue
    if (o.type === 'USER_INPUT' || o.source === 'USER_EXPLICIT' || o.type === 'user') {
      return { found: '', pendingFlush: true }
    }
    if (o.type === 'PLANNER_RESPONSE' || (o.source === 'MODEL' && o.model)) {
      let text = typeof o.content === 'string' ? o.content.trim() : ''
      if (Array.isArray(o.truncated_fields) && o.truncated_fields.includes('content')) {
        const fullFile = file.replace(/transcript\.jsonl$/, 'transcript_full.jsonl')
        const fullLines = readJsonLines(fullFile)
        for (let j = fullLines.length - 1; j >= 0; j -= 1) {
          let fo
          try { fo = JSON.parse(fullLines[j]) } catch { continue }
          if (fo && fo.step_index === o.step_index && typeof fo.content === 'string') {
            text = fo.content.trim()
            break
          }
        }
      }
      if (text) return { found: text, pendingFlush: false }
      continue
    }
    const msg = o.message || o
    if (o.type === 'assistant' || (msg && msg.role === 'assistant')) {
      const c = msg.content
      const text = typeof c === 'string'
        ? c.trim()
        : Array.isArray(c)
          ? c.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n').trim()
          : ''
      if (text) return { found: text, pendingFlush: false }
    }
  }
  return { found: '', pendingFlush: false }
}

function lastAssistantText(file, waitIfPending = false) {
  let res = scanLastAssistant(file)
  if (!res.found && res.pendingFlush && waitIfPending) {
    sleepMs(60)
    res = scanLastAssistant(file)
  }
  return res.found
}

function emit(obj) {
  process.stdout.write(JSON.stringify(obj))
}

try {
  const input = parseJson(await readStdin())
  const event = String(input.hookEventName || '')
  const session = String(input.conversationId || input.conversation_id || input.session_id || 'unknown')
  const transcriptPath = String(input.transcriptPath || input.transcript_path || '')
  const root = dataRoot()

  if (event === 'SessionStart') {
    const { db, cfg } = openDb(root)
    consolidate(db)
    const card = renderCard(db, cfg, { session })
    setState(db, `woke:${session}`, Date.now())
    if (process.env.WAKE_NO_BAR !== '1') autoStartBarIfEnabled(root)
    emit({
      injectSteps: [
        {
          systemMessage: {
            systemMessage: card,
          },
        },
      ],
    })
  } else if (event === 'PreInvocation') {
    const invNum = Number(input.invocationNum ?? 0)
    if (invNum !== 0) {
      emit({ injectSteps: [], terminationBehavior: '' })
    } else {
      const { db, cfg } = openDb(root)
      const injectSteps = []
      const wokeAt = Number(getState(db, `woke:${session}`) || 0)
      if (!wokeAt || Date.now() - wokeAt > WOKE_TTL_MS) {
        consolidate(db)
        const card = renderCard(db, cfg, { session })
        setState(db, `woke:${session}`, Date.now())
        if (process.env.WAKE_NO_BAR !== '1') autoStartBarIfEnabled(root)
        injectSteps.push({
          systemMessage: {
            systemMessage: card,
          },
        })
      }

      const text = cleanUserText(input.lastUserInput || input.prompt) || lastUserFromTranscript(transcriptPath)
      if (text && !isInjected(text) && !/^\/[a-z0-9_-]+$/i.test(text)) {
        const hash = createHash('sha256').update(text).digest('hex').slice(0, 16)
        const stepTag = `${input.initialNumSteps ?? -1}:${hash}`
        if (getState(db, `last-user:${session}`) !== stepTag) {
          appendEvent(db, {
            device: cfg.device,
            session,
            role: 'user',
            text,
            meta: { cwd: input.cwd || '', source: 'PreInvocation' },
          })
          setState(db, `last-user:${session}`, stepTag)
        }
      }
      emit({ injectSteps, terminationBehavior: '' })
    }
  } else if (event === 'Stop') {
    const reason = String(input.terminationReason || '').replace(/^EXECUTOR_TERMINATION_REASON_/, '')
    const text = String(input.last_assistant_message || lastAssistantText(transcriptPath, reason === 'NO_TOOL_CALL')).trim()
    if (text) {
      const { db, cfg } = openDb(root)
      const hash = createHash('sha256').update(text).digest('hex').slice(0, 16)
      if (getState(db, `last-assistant:${session}`) !== hash) {
        appendEvent(db, {
          device: cfg.device,
          session,
          role: 'assistant',
          text: text.slice(0, 4000),
          meta: { source: 'Stop' },
        })
        setState(db, `last-assistant:${session}`, hash)
      }
    }
    emit({ decision: 'allow' })
  } else {
    emit({})
  }
} catch {
  /* 静默放行，不阻塞正常会话 */
}
process.exit(0)
