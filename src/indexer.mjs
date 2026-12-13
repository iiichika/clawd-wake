// 检索：FTS5 BM25 + ACT-R 近因 + 时间窗；与参考实现同一套打分思路。
import { rowToEntry } from './consolidate.mjs'
import { dayOf } from './time.mjs'
import { ftsQuery, terms } from './schema.mjs'
import { getState } from './db.mjs'

export function exactDayOf(q, now = new Date()) {
  const shift = (n) => { const d = new Date(now); d.setDate(d.getDate() + n); return dayOf(d) }
  if (/前天/.test(q)) return shift(-2)
  if (/昨天|昨晚/.test(q)) return shift(-1)
  if (/今天|今日|刚才/.test(q)) return shift(0)
  const abs = String(q).match(/(\d{4})-(\d{2})-(\d{2})/)
  if (abs) return abs[0]
  return null
}

export function softWindowOf(q, now = new Date()) {
  const back = (days) => { const d = new Date(now); d.setDate(d.getDate() - days); return dayOf(d) }
  if (/上周|上星期/.test(q)) return { from: back(14), to: back(7) }
  if (/上个月|上月/.test(q)) return { from: back(60), to: back(30) }
  if (/去年/.test(q)) return { from: back(730), to: back(365) }
  const m = String(q).match(/最近(\d+)天/)
  if (m) return { from: back(Number(m[1])), to: dayOf(now) }
  if (/最近|这几天/.test(q)) return { from: back(7), to: dayOf(now) }
  return null
}

export function baseLevel(times, now = Date.now()) {
  const ts = (times || []).map((t) => Date.parse(t)).filter((n) => Number.isFinite(n) && n <= now)
  if (!ts.length) return 0
  const sum = ts.reduce((a, t) => a + Math.pow(Math.max(1, (now - t) / 1000), -0.5), 0)
  return Math.log(Math.max(1e-9, sum))
}

function usageMap(db) {
  const map = new Map()
  for (const r of db.prepare('SELECT id, at, kind FROM usages ORDER BY at').all()) {
    if (r.kind === 'revoked') { map.delete(r.id); continue }
    map.set(r.id, r.at)
  }
  return map
}

function matchedCount(queryTerms, haystack) {
  const set = new Set(queryTerms)
  let n = 0
  for (const t of set) if (haystack.includes(t)) n += 1
  return { n, total: set.size }
}

function lexical(db, table, idCol, q, limit = 200) {
  const match = ftsQuery(q)
  if (!match) return []
  try {
    return db.prepare(`SELECT t.*, bm25(${table}) AS rank FROM ${table} JOIN ${table === 'entries_fts' ? 'entries' : 'anchors'} t ON t.id = ${table}.${idCol} WHERE ${table} MATCH ? ORDER BY rank LIMIT ?`)
      .all(match, limit)
  } catch {
    return []
  }
}

function fallbackLike(db, table, q, limit = 50) {
  const needle = `%${String(q).replace(/[%_]/g, '')}%`
  if (table === 'entries') {
    return db.prepare('SELECT * FROM entries WHERE title LIKE ? OR gist LIKE ? OR text LIKE ? ORDER BY to_ts DESC LIMIT ?')
      .all(needle, needle, needle, limit)
  }
  return db.prepare('SELECT * FROM anchors WHERE title LIKE ? OR body LIKE ? ORDER BY created_at DESC LIMIT ?')
    .all(needle, needle, limit)
}

export function recall(db, query, { limit = 5, now = new Date() } = {}) {
  const q = String(query || '').trim()
  const qt = [...new Set(terms(q).filter((t) => !/^\d+$/.test(t)))]
  const exact = exactDayOf(q, now)
  const soft = exact ? null : softWindowOf(q, now)
  const usages = usageMap(db)
  const marks = new Map()

  const add = (id, kind, rel, why, haystack) => {
    if (!marks.has(id)) marks.set(id, { id, kind, rel: 0, why: [], haystack: '' })
    const m = marks.get(id)
    m.rel += rel
    if (!m.why.includes(why)) m.why.push(why)
    m.haystack += `\n${haystack}`
  }

  const entryRows = lexical(db, 'entries_fts', 'entry_id', q) || []
  for (const row of entryRows) {
    const e = rowToEntry(row)
    add(e.id, 'entry', -Number(row.rank) || 0, '主题', [e.title, e.gist, e.text, e.note_text, (e.topics || []).join(' ')].join(' '))
  }
  const anchorRows = lexical(db, 'anchors_fts', 'anchor_id', q) || []
  for (const a of anchorRows) {
    add(a.id, 'anchor', (-Number(a.rank) || 0) * 1.3, '锚点', [a.title, a.body, a.cue, a.scene, a.tags].join(' '))
  }

  // FTS 没命中（单字、符号、极短查询）时退回 LIKE，别假装没有记忆
  if (!marks.size) {
    for (const row of fallbackLike(db, 'entries', q)) {
      const e = rowToEntry(row)
      add(e.id, 'entry', 0.5, '字面', [e.title, e.gist].join(' '))
    }
    for (const a of fallbackLike(db, 'anchors', q)) add(a.id, 'anchor', 0.65, '锚点', [a.title, a.body].join(' '))
  }

  const out = []
  for (const m of marks.values()) {
    if (m.kind === 'entry') {
      const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(m.id)
      if (!e) continue
      const day = dayOf(e.from_ts)
      if (exact && day !== exact) continue
      const times = [e.to_ts, usages.get(e.id)].filter(Boolean)
      out.push({
        id: m.id, kind: 'entry', title: e.title, brief: e.gist, from: e.from_ts, to: e.to_ts,
        tier: e.tier, salience: e.salience, why: m.why,
        rel: m.rel * (e.salience === 'high' ? 1.15 : 1), bl: baseLevel(times, now.getTime()),
        bonus: soft && day >= soft.from && day <= soft.to ? 1 : 0, haystack: m.haystack,
      })
    } else {
      const a = db.prepare('SELECT * FROM anchors WHERE id = ?').get(m.id)
      if (!a) continue
      const day = dayOf(a.created_at)
      if (exact && day !== exact) continue
      out.push({
        id: m.id, kind: 'anchor', title: a.title, brief: String(a.body).replace(/\s+/g, ' ').slice(0, 80),
        from: a.created_at, to: a.created_at, tier: 'reflection', salience: 'high', why: m.why,
        rel: m.rel, bl: baseLevel([a.created_at, usages.get(a.id)].filter(Boolean), now.getTime()),
        bonus: soft && day >= soft.from && day <= soft.to ? 1 : 0, haystack: m.haystack,
      })
    }
  }

  // 各维 min-max 归一后等权相加，再按最近时间兜底排序
  const norm = (key) => {
    const vs = out.map((x) => x[key])
    const min = Math.min(...vs)
    const max = Math.max(...vs)
    return (v) => (max - min < 1e-9 ? 1 : (v - min) / (max - min))
  }
  const nRel = norm('rel')
  const nBl = norm('bl')
  for (const x of out) {
    x.final = nRel(x.rel) + nBl(x.bl) + 0.15 * x.bonus
    const m = matchedCount(qt, x.haystack)
    x.matched = m.n
    x.coverage = m.total ? m.n / m.total : 0
    delete x.haystack
  }
  out.sort((a, b) => b.final - a.final || String(b.to).localeCompare(String(a.to)))
  const results = out.slice(0, limit)
  const weak = results.length === 0 || (results[0].coverage < 0.4)
  const need = []
  if (weak) {
    if (exact) need.push('这段时间里没有这件事的记录')
    else if (!soft) need.push('哪段时间（昨天/上周/几月几号）')
    if (!qt.length) need.push('大概在说什么（一两个词）')
    if (qt.length && !results.length) need.push('跟谁有关，或者在做什么')
  }
  return { query: q, exact, soft, results, weak, need, total: out.length }
}

export function openItem(db, id) {
  const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id)
  if (e) {
    const item = rowToEntry(e)
    let sources = []
    try { sources = JSON.parse(item.sources || '[]') } catch { sources = [] }
    const events = sources.length
      ? db.prepare(`SELECT * FROM events WHERE id IN (${sources.map(() => '?').join(',')}) ORDER BY ts`).all(...sources)
      : []
    return { kind: 'entry', item, events: events.map((r) => ({ id: r.id, ts: r.ts, role: r.role, text: r.text })) }
  }
  const a = db.prepare('SELECT * FROM anchors WHERE id = ?').get(id)
  if (a) return { kind: 'anchor', item: a }
  return null
}

export function recordUse(db, ids, kind = 'confirmed') {
  const at = new Date().toISOString()
  const stmt = db.prepare('INSERT INTO usages(id, at, kind) VALUES(?,?,?)')
  for (const id of ids) stmt.run(id, at, kind)
  return { recorded: ids.length }
}

export function pendingSink(db) {
  return getState(db, 'pending-sink') || {}
}
