// 读取记忆状态摘要（供侧边栏面板、悬浮状态条控制器与 CLI 复用）
import { existsSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { openDb } from './db.mjs'
import { dataRoot } from './paths.mjs'
import { renderCard } from './card.mjs'

const SQL = `SELECT json_object(
  'events', (SELECT COUNT(*) FROM events),
  'entries', (SELECT COUNT(*) FROM entries),
  'high', (SELECT COUNT(*) FROM entries WHERE salience = 'high'),
  'anchors', (SELECT COUNT(*) FROM anchors),
  'tombstones', (SELECT COUNT(*) FROM tombstones),
  'recent', (SELECT json_group_array(json_object('title', title, 'when', created_at, 'topic', topic, 'kind', kind)) FROM (SELECT title, created_at, topic, kind FROM anchors ORDER BY created_at DESC LIMIT 5)),
  'now', (SELECT value FROM state WHERE key = 'now')
) AS s;`

export function queryWakeStatus(root = dataRoot(), { includeCard = false, session = '' } = {}) {
  try {
    const { db, cfg } = openDb(root)
    const row = db.prepare(SQL).get()
    const base = JSON.parse((row && row.s) || '{}')

    let fileCfg = {}
    try {
      if (existsSync(`${cfg.root}/config.json`)) {
        fileCfg = JSON.parse(readFileSync(`${cfg.root}/config.json`, 'utf8'))
      }
    } catch { /* ignore */ }

    let now = null
    try { now = base.now ? JSON.parse(base.now) : null } catch { /* ignore */ }

    const doing = now && now.doings
      ? Object.values(now.doings)
          .filter((x) => x && x.text)
          .sort((a, b) => String(b.at).localeCompare(String(a.at)))[0]?.text ?? null
      : null

    const open = now && Array.isArray(now.open)
      ? now.open.map((x) => x && x.text).filter(Boolean)
      : []

    return {
      ok: true,
      name: cfg.name,
      root: cfg.root,
      events: Number(base.events) || 0,
      entries: Number(base.entries) || 0,
      high: Number(base.high) || 0,
      anchors: Number(base.anchors) || 0,
      tombstones: Number(base.tombstones) || 0,
      recent: Array.isArray(base.recent) ? base.recent.slice(0, 5) : [],
      doing,
      open,
      semantic: Boolean(fileCfg.semantic ?? cfg.semantic),
      sync: cfg.mirrorDir ? `镜像 ${basename(cfg.mirrorDir) || cfg.mirrorDir}` : '本地',
      mirrorDir: cfg.mirrorDir || '',
      ...(includeCard ? { card: renderCard(db, cfg, { session }) } : {}),
    }
  } catch (err) {
    return {
      ok: false,
      error: String((err && err.message) || err),
      events: 0,
      entries: 0,
      high: 0,
      anchors: 0,
      tombstones: 0,
      recent: [],
      doing: null,
      open: [],
      semantic: false,
      sync: '本地',
    }
  }
}
