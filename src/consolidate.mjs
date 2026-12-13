// 巩固：事件 → 条目（观察）。分段按话题切换 + 时间间隔 + 长度，可整块重算。
import { tx } from './db.mjs'
import { gateOf, isInjected } from './rules.mjs'
import { ftsTerms, terms } from './schema.mjs'
import { hashOf } from './store.mjs'

const GAP_MS = 30 * 60 * 1000
const MAX_EVENTS = 24
const MAX_SPAN_MS = 45 * 60 * 1000
const NEW_TOPIC = /(再插一个问题|另外|下一个|换一个|先问|想问|为什么|怎么|能不能|要不要|帮我|查一下|开始吧|动手吧)/
const STOP = new Set(('我们,你们,他们,这个,那个,就是,不是,可以,什么,怎么,因为,所以,但是,如果,然后,现在,已经,还是,一个,一下,这样,那样,时候,自己,没有,知道,觉得,应该,可能,其实,关于,对于,以及,或者,而且,不过,只是,这种,那种,这里,那里,这么,那么,的话,一点,一起').split(','))

function bigrams(text) {
  return terms(text).filter((t) => t.length >= 2)
}

export function topTerms(text, n = 6) {
  const freq = new Map()
  for (const t of bigrams(text)) {
    if (STOP.has(t) || /^\d+$/.test(t)) continue
    freq.set(t, (freq.get(t) || 0) + 1)
  }
  return [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([term, count]) => ({ term, count }))
}

const entitiesOf = (text) => {
  const s = new Set()
  for (const m of String(text).matchAll(/[「“"《]([^」”"》]{1,12})[」”"》]/g)) s.add(m[1])
  for (const m of String(text).matchAll(/\b[A-Z][A-Za-z0-9_-]{1,20}\b/g)) s.add(m[0])
  return [...s].slice(0, 8)
}

const looksLikeJunk = (t) => !t || t.trim().length < 6 || /^(重启了|继续|好的|嗯|开始吧|下一项吧|看你自己|行)$/.test(t.trim())

export function gistOf(text) {
  const clean = String(text).replace(/\s+/g, ' ').trim()
  if (clean.length <= 80) return clean
  const sents = clean.split(/(?<=[。！？!?；;])/).filter(Boolean)
  const first = sents[0] || clean.slice(0, 80)
  return first.length <= 80 ? first : first.slice(0, 80)
}

function bestTitle(events) {
  const his = events.filter((e) => e.role === 'user')
  for (const e of [...his, ...events]) {
    const t = String(e.text || '').trim()
    if (looksLikeJunk(t)) continue
    return gistOf(t).replace(/\s+/g, ' ').replace(/[。！？；]+$/, '').slice(0, 24)
  }
  return gistOf(events.map((e) => e.text).join(' ')).slice(0, 24)
}

export function splitEpisodes(events, { maxEvents = MAX_EVENTS, maxSpanMs = MAX_SPAN_MS, topicShift = true } = {}) {
  const by = new Map()
  for (const e of events) {
    const k = `${e.device}|${e.session}`
    if (!by.has(k)) by.set(k, [])
    by.get(k).push(e)
  }
  const eps = []
  for (const list of by.values()) {
    list.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts) || a.seq - b.seq)
    let cur = null
    let last = 0
    for (const e of list) {
      const t = Date.parse(e.ts)
      const tooLong = cur && (cur.events.length >= maxEvents || t - Date.parse(cur.events[0].ts) > maxSpanMs)
      const shifted = topicShift && cur && e.role === 'user' && NEW_TOPIC.test(String(e.text || '')) && cur.events.length >= 4
      if (!cur || t - last > GAP_MS || tooLong || shifted) {
        if (cur) eps.push(cur)
        cur = { events: [e] }
      } else cur.events.push(e)
      last = t
    }
    if (cur) eps.push(cur)
  }
  return eps
}

export function entryFromEpisode(ep) {
  const first = ep.events[0]
  const text = ep.events.map((e) => e.text).join('\n')
  const topics = topTerms(text)
  const gated = ep.events.filter((e) => e.role === 'user').map((e) => gateOf(e.text)).filter((g) => g.signals.length)
  const signals = [...new Set(gated.flatMap((g) => g.signals))]
  const importance = gated.reduce((a, g) => Math.max(a, g.importance), 0)
  const his = ep.events.filter((e) => e.role === 'user')
  const noteMarkers = /(不支持|必须|结论|根因|原因是|所以要|注意|判据|规则是|实测|导致|因此|不能)/
  const noteText = [...new Set(ep.events.filter((e) => e.role !== 'user')
    .flatMap((e) => String(e.text).replace(/\s+/g, ' ').split(/(?<=[。！？；])/))
    .map((x) => x.trim()).filter((x) => x.length >= 10 && noteMarkers.test(x)))].join(' ').slice(0, 240)
  const indexText = (his.length ? his : ep.events).map((e) => String(e.text).replace(/\s+/g, ' ').trim())
    .join(' ｜ ').slice(0, 600)
  return {
    id: `ep-${hashOf(first.id)}`,
    session: `${first.device}:${first.session}`,
    from_ts: first.ts,
    to_ts: ep.events[ep.events.length - 1].ts,
    n: ep.events.length,
    title: gated.length ? gistOf(gated[0].own).slice(0, 24) : bestTitle(ep.events),
    gist: gistOf(text),
    text,
    topics: JSON.stringify(topics.map((t) => t.term)),
    entities: JSON.stringify(entitiesOf(text)),
    scene: String(first.meta?.scene || ''),
    question: ep.events.find((e) => e.meta?.question)?.meta.question || '',
    salience: gated.length ? 'high' : 'low',
    importance,
    tier: 'observation',
    signals: JSON.stringify(signals),
    cue: JSON.stringify([...topics.slice(0, 3).map((t) => t.term), String(first.ts).slice(0, 10)]),
    sources: JSON.stringify(ep.events.map((e) => e.id)),
    note_text: noteText,
    index_text: indexText,
  }
}

export function entryTerms(item) {
  return ftsTerms([
    item.title,
    item.gist,
    item.text,
    JSON.parse(item.topics || '[]').join(' '),
    JSON.parse(item.entities || '[]').join(' '),
    item.note_text,
    item.scene,
    item.question,
  ].filter(Boolean).join('\n'))
}

export function consolidate(db, { rebuild = false } = {}) {
  if (rebuild) {
    tx(db, () => {
      db.exec('DELETE FROM entries')
      db.exec('DELETE FROM entries_fts')
      db.exec('UPDATE events SET entry_id = NULL')
    })
  }
  const rows = db.prepare('SELECT * FROM events WHERE entry_id IS NULL ORDER BY ts, seq').all()
  const events = rows.map((r) => ({
    id: r.id, device: r.device, session: r.session, seq: r.seq, ts: r.ts, role: r.role, text: r.text,
    meta: (() => { try { return JSON.parse(r.meta) } catch { return {} } })(),
  })).filter((e) => !isInjected(e.text))
  if (!events.length) return { created: 0, episodes: 0 }

  // 已过滤掉的注入事件也要标记，否则每次都会重扫
  const injectedIds = rows.filter((r) => isInjected(r.text)).map((r) => r.id)
  if (injectedIds.length) {
    tx(db, () => {
      const stmt = db.prepare('UPDATE events SET entry_id = ? WHERE id = ?')
      for (const id of injectedIds) stmt.run('injected', id)
    })
  }

  const dead = new Set(db.prepare('SELECT id FROM tombstones').all().map((r) => r.id))
  const eps = splitEpisodes(events)
  let created = 0
  let skipped = 0
  tx(db, () => {
    const insert = db.prepare(`INSERT OR IGNORE INTO entries(
      id, session, from_ts, to_ts, n, title, gist, text, topics, entities, scene, question,
      salience, importance, tier, signals, cue, sources, note_text, index_text
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    const mark = db.prepare('UPDATE events SET entry_id = ? WHERE id = ?')
    const fts = db.prepare('INSERT INTO entries_fts(entry_id, terms) VALUES(?, ?)')
    for (const ep of eps) {
      const item = entryFromEpisode(ep)
      if (dead.has(item.id)) {
        // 已遗忘的条目不再复生；事件标成墓碑，避免每轮重扫
        for (const e of ep.events) mark.run('tombstoned', e.id)
        skipped += 1
        continue
      }
      const r = insert.run(
        item.id, item.session, item.from_ts, item.to_ts, item.n, item.title, item.gist, item.text,
        item.topics, item.entities, item.scene, item.question, item.salience, item.importance,
        item.tier, item.signals, item.cue, item.sources, item.note_text, item.index_text,
      )
      if (Number(r.changes) > 0) {
        fts.run(item.id, entryTerms(item))
        created += 1
      } else skipped += 1
      for (const e of ep.events) mark.run(item.id, e.id)
    }
  })
  return { created, skipped, episodes: eps.length }
}

export function loadEntries(db) {
  return db.prepare('SELECT * FROM entries').all().map(rowToEntry)
}

export function rowToEntry(row) {
  const json = (v, d) => { try { return JSON.parse(v) } catch { return d } }
  return {
    ...row,
    topics: json(row.topics, []),
    entities: json(row.entities, []),
    signals: json(row.signals, []),
    cue: json(row.cue, []),
    sources: json(row.sources, []),
  }
}
