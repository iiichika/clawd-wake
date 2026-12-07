// 遗忘：立墓碑（同步传播），条目从索引移除；高显著不沉，转锚点。
import { getState, setState, tx } from './db.mjs'
import { tombstoneAnchor } from './anchor.mjs'
import { recall } from './indexer.mjs'

const DAY = 86400000
export const SINK_AFTER_DAYS = 30
export const COOLING_MS = 24 * 60 * 60 * 1000
const KEEP = /雷点|承诺|人格|重要时刻|规则/

function lastUsedMap(db) {
  const map = new Map()
  for (const r of db.prepare('SELECT id, at, kind FROM usages ORDER BY at').all()) {
    if (r.kind === 'self-claim') continue
    if (r.kind === 'revoked') { map.delete(r.id); continue }
    map.set(r.id, r.at)
  }
  return map
}

export function forget(db, cfg, { ids = [], query = '', why = 'forgotten', force = false } = {}) {
  const targets = new Set(ids)
  if (query) {
    for (const r of recall(db, query, { limit: 20 }).results) targets.add(r.id)
  }
  if (!targets.size) return { ok: false, reason: '没有给出要遗忘的 id 或线索' }
  const done = []
  tx(db, () => {
    for (const id of targets) {
      const entry = db.prepare('SELECT id, salience FROM entries WHERE id = ?').get(id)
      if (entry) {
        if (!force && entry.salience === 'high') {
          done.push(`${id}（高显著，拒绝删除；force=true 可强制）`)
          continue
        }
        db.prepare('DELETE FROM entries WHERE id = ?').run(id)
        db.prepare('DELETE FROM entries_fts WHERE entry_id = ?').run(id)
        db.prepare('INSERT OR REPLACE INTO tombstones(id, why, at) VALUES(?,?,?)').run(id, why, new Date().toISOString())
        done.push(id)
        continue
      }
      const anchor = db.prepare('SELECT id, topic, kind FROM anchors WHERE id = ?').get(id)
      if (anchor) {
        if (!force && (KEEP.test(String(anchor.topic || '')) || KEEP.test(String(anchor.kind || '')))) {
          done.push(`${id}（高显著，拒绝删除；force=true 可强制）`)
          continue
        }
        if (tombstoneAnchor(db, cfg.anchorsDir, id, why)) done.push(id)
      }
    }
  })
  return { ok: true, forgotten: done }
}

/** 待沉候选：超过 30 天没被确认使用，且不是高显著 */
export function planSink(db, { days = SINK_AFTER_DAYS, now = Date.now() } = {}) {
  const used = lastUsedMap(db)
  const rows = db.prepare('SELECT id, title, to_ts, salience, tier FROM entries').all()
  const out = []
  for (const r of rows) {
    if (r.salience === 'high') continue
    const last = used.get(r.id) || r.to_ts
    const age = now - Date.parse(last)
    if (Number.isFinite(age) && age > days * DAY) out.push({ id: r.id, title: r.title, last, days: Math.floor(age / DAY) })
  }
  return out
}

/** 冷静期：第一次上榜只登记时间；满 24 小时仍在榜上才执行 */
export function coolingGate(db, candidates, { now = Date.now(), coolingMs = COOLING_MS } = {}) {
  const prev = getState(db, 'pending-sink') || {}
  const next = {}
  const ready = []
  const listed = []
  for (const c of candidates) {
    const since = prev[c.id] ? Date.parse(prev[c.id]) : now
    next[c.id] = new Date(since).toISOString()
    if (now - since >= coolingMs) ready.push(c)
    else listed.push({ ...c, since: new Date(since).toISOString() })
  }
  setState(db, 'pending-sink', next)
  return { ready, listed }
}

export function applySink(db, cfg, ids) {
  const protectedIds = new Set(db.prepare("SELECT id FROM entries WHERE salience = 'high'").all().map((r) => r.id))
  const safe = ids.filter((id) => !protectedIds.has(id))
  if (!safe.length) return { sunk: 0, refused: ids.length }
  tx(db, () => {
    const tomb = db.prepare('INSERT OR REPLACE INTO tombstones(id, why, at) VALUES(?,?,?)')
    const del = db.prepare('DELETE FROM entries WHERE id = ?')
    const delFts = db.prepare('DELETE FROM entries_fts WHERE entry_id = ?')
    for (const id of safe) {
      tomb.run(id, 'sink', new Date().toISOString())
      del.run(id)
      delFts.run(id)
    }
  })
  return { sunk: safe.length, refused: ids.length - safe.length }
}
