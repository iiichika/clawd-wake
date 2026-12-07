// 正在做 / 悬而未决：当场记下，完成即关；按会话分格。
import { getState, setState } from './db.mjs'

const MAX_OPEN = 8
const id = () => Math.random().toString(36).slice(2, 8)

export function readNow(db) {
  const j = getState(db, 'now')
  if (j && j.v === 2 && j.doings) return { v: 2, doings: j.doings, open: Array.isArray(j.open) ? j.open : [] }
  return { v: 2, doings: {}, open: [] }
}

function save(db, all) {
  setState(db, 'now', { v: 2, doings: all.doings, open: all.open })
}

const latest = (doings) => Object.values(doings || {}).filter((x) => x && x.text)
  .sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null

export function viewNow(db, session = '') {
  const all = readNow(db)
  const doing = session ? (all.doings[session] || null) : latest(all.doings)
  return { v: 2, doing, doings: all.doings, open: all.open }
}

export function setDoing(db, text, { device = '', session = '' } = {}) {
  const all = readNow(db)
  const key = String(session || 'legacy')
  if (text) all.doings[key] = { text: String(text).slice(0, 80), at: new Date().toISOString(), device, session: key }
  else delete all.doings[key]
  save(db, all)
  return viewNow(db, session)
}

export function addOpen(db, text, { device = '', session = '' } = {}) {
  const all = readNow(db)
  const item = { id: id(), text: String(text).slice(0, 80), at: new Date().toISOString(), device, session: String(session || '') }
  all.open = [...all.open, item].slice(-MAX_OPEN)
  save(db, all)
  return item
}

export function readClosed(db) {
  const v = getState(db, 'now-closed')
  return Array.isArray(v) ? v : []
}

function addClosed(db, ids) {
  if (!ids.length) return
  const list = readClosed(db)
  const have = new Set(list.map((x) => x.id))
  const at = new Date().toISOString()
  for (const id of ids) if (!have.has(id)) list.push({ id, at })
  setState(db, 'now-closed', list.slice(-500))
}

export function closeOpen(db, key) {
  const all = readNow(db)
  const before = all.open.length
  const hit = all.open.filter((x) => x.id === key || String(x.text).includes(String(key)))
  all.open = all.open.filter((x) => x.id !== key && !String(x.text).includes(String(key)))
  save(db, all)
  addClosed(db, hit.map((x) => x.id))
  return before - all.open.length
}

export function expireOpen(db, days = 7) {
  const all = readNow(db)
  const cut = Date.now() - days * 86400000
  const expired = all.open.filter((x) => Date.parse(x.at) <= cut)
  all.open = all.open.filter((x) => Date.parse(x.at) > cut)
  save(db, all)
  addClosed(db, expired.map((x) => x.id))
  return viewNow(db)
}

export function mergeNow(local, remotes, closedIds = new Set()) {
  const all = [local, ...remotes].filter(Boolean)
  const doings = {}
  const keep = (k, v) => {
    if (!v || !v.text) return
    if (!doings[k] || String(v.at) > String(doings[k].at)) doings[k] = v
  }
  for (const s of all) for (const [k, v] of Object.entries((s && s.doings) || {})) keep(k, v)
  const map = new Map()
  for (const s of all) for (const o of s.open || []) if (!closedIds.has(o.id) && !map.has(o.id)) map.set(o.id, o)
  const open = [...map.values()].sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(-MAX_OPEN)
  return { v: 2, doings, open }
}
