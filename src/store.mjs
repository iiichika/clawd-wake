import { createHash } from 'node:crypto'
import { getState, setState, tx } from './db.mjs'
import { dayOf } from './time.mjs'

export const hashOf = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 16)

export function normalizeEvent(e) {
  return {
    id: String(e.id),
    device: String(e.device),
    session: String(e.session),
    seq: Number(e.seq),
    ts: new Date(e.ts).toISOString(),
    role: String(e.role || 'user'),
    text: String(e.text ?? ''),
    meta: e.meta && typeof e.meta === 'object' ? e.meta : {},
  }
}

export function nextSeq(db, device, session) {
  const key = `seq:${device}:${session}`
  const persisted = Number(getState(db, key)) || 0
  const row = db.prepare('SELECT MAX(seq) AS m FROM events WHERE device = ? AND session = ?').get(device, session)
  const next = Math.max(persisted, Number(row?.m) || 0) + 1
  setState(db, key, next)
  return next
}

/** 追加一条事件；同 id 幂等。返回 {appended, id, duplicate} */
export function appendEvent(db, { device, session, role = 'user', text, ts = new Date(), meta = {} }) {
  const iso = ts instanceof Date ? ts.toISOString() : new Date(ts).toISOString()
  const clean = String(text ?? '').trim()
  if (!clean) return { appended: false, reason: '空文本' }
  return tx(db, () => {
    const seq = nextSeq(db, device, session)
    let id = `${device}:${session}:${seq}`
    let dup = db.prepare('SELECT id FROM events WHERE id = ?').get(id)
    while (dup) {
      const again = nextSeq(db, device, session)
      id = `${device}:${session}:${again}`
      dup = db.prepare('SELECT id FROM events WHERE id = ?').get(id)
    }
    db.prepare('INSERT INTO events(id, device, session, seq, ts, role, text, meta) VALUES(?,?,?,?,?,?,?,?)')
      .run(id, device, session, seq, iso, role, clean, JSON.stringify(meta))
    const back = db.prepare('SELECT id FROM events WHERE id = ?').get(id)
    if (!back) throw new Error('写后读回失败')
    return { appended: true, id, seq }
  })
}

/** 批量导入（同步用），按 id 去重 */
export function importEvents(db, events) {
  let added = 0
  tx(db, () => {
    const stmt = db.prepare('INSERT OR IGNORE INTO events(id, device, session, seq, ts, role, text, meta) VALUES(?,?,?,?,?,?,?,?)')
    for (const raw of events) {
      let e
      try { e = normalizeEvent(raw) } catch { continue }
      if (!e.id || !e.text) continue
      const r = stmt.run(e.id, e.device, e.session, e.seq, e.ts, e.role, e.text, JSON.stringify(e.meta))
      added += Number(r.changes) || 0
    }
  })
  return { added }
}

export function listEvents(db, { session = '', limit = 20, role = '' } = {}) {
  const where = []
  const args = []
  if (session) { where.push('session = ?'); args.push(session) }
  if (role) { where.push('role = ?'); args.push(role) }
  const sql = `SELECT * FROM events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ts DESC LIMIT ?`
  return db.prepare(sql).all(...args, limit).map(rowToEvent)
}

export function eventsOfDay(db, device, day) {
  return db.prepare("SELECT * FROM events WHERE device = ? AND date(ts, 'localtime') = ? ORDER BY seq").all(device, day).map(rowToEvent)
}

export function allDevices(db) {
  return db.prepare('SELECT DISTINCT device FROM events').all().map((r) => r.device)
}

export function allDays(db, device) {
  return db.prepare("SELECT DISTINCT date(ts, 'localtime') AS day FROM events WHERE device = ? ORDER BY day").all(device).map((r) => r.day)
}

export function rowToEvent(row) {
  let meta = {}
  try { meta = JSON.parse(row.meta) } catch { /* ignore */ }
  return { id: row.id, device: row.device, session: row.session, seq: row.seq, ts: row.ts, role: row.role, text: row.text, meta }
}

export function eventStats(db) {
  const total = db.prepare('SELECT COUNT(*) AS c FROM events').get().c
  const days = db.prepare("SELECT COUNT(DISTINCT date(ts, 'localtime')) AS c FROM events").get().c
  const sessions = db.prepare('SELECT COUNT(DISTINCT session) AS c FROM events').get().c
  return { events: total, days, sessions }
}

export function recentUserLines(db, session, limit = 2) {
  return db.prepare("SELECT * FROM events WHERE session = ? AND role = 'user' ORDER BY ts DESC LIMIT ?")
    .all(session, limit).map(rowToEvent).reverse()
}

export function lastEvent(db) {
  const row = db.prepare('SELECT * FROM events ORDER BY ts DESC LIMIT 1').get()
  return row ? rowToEvent(row) : null
}

export function dayFromTs(ts) {
  return dayOf(ts)
}
