// 记一条：锚点 + 主档一行。两个入口（mem_remember / mem_rule）共用。
import { copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { saveAnchor } from './anchor.mjs'
import { appendEntry, appendRule, ensureMainDoc } from './maindoc.mjs'
import { dayOf } from './time.mjs'

export function remember(db, cfg, args, { rule = false, session = '' } = {}) {
  const title = String(args?.title || '').trim()
  const body = String(args?.body || '').trim()
  if (!title || !body) return { ok: false, reason: '标题与正文都不能为空' }
  ensureMainDoc(cfg)
  const a = saveAnchor(db, cfg.anchorsDir, {
    title, body,
    topic: args?.topic || '事件',
    kind: args?.kind || '事',
    cue: args?.cue || '',
    scene: args?.scene || '',
    tags: args?.tags || '',
    device: cfg.device,
    supersedes: args?.supersedes || '',
    session,
  })
  if (!a.ok) return { ok: false, reason: a.reason || '锚点没写成' }
  mkdirSync(join(cfg.root, 'backups'), { recursive: true })
  try { copyFileSync(cfg.mainFile, join(cfg.root, 'backups', `MAIN-${Date.now()}.md`)) } catch { /* 首次可能为空 */ }
  const at = dayOf(new Date())
  const r = rule
    ? appendRule(db, cfg.mainFile, { at, title, body: body.slice(0, 120), supersedes: String(args?.supersedes || '') })
    : appendEntry(db, cfg.mainFile, { at, title, body: body.slice(0, 120), device: cfg.device })
  if (r.lostLines > 0) return { ok: false, reason: `主档丢了 ${r.lostLines} 行，已停止` }
  return {
    ok: true,
    id: a.id,
    file: a.file,
    mainLine: r.line || '',
    duplicated: Boolean(a.duplicated || !r.appended),
  }
}
