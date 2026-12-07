// 向量索引：文本变了才重算；模型不可用时返回 null，上层退回纯 BM25。
import { createHash } from 'node:crypto'
import { cosine, embed } from './embed.mjs'
import { rowToEntry } from './consolidate.mjs'

const hash16 = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 16)

export const entryText = (e) => [e.title, e.gist, (e.topics || []).join(' '), e.scene, e.question].filter(Boolean).join('｜')
export const anchorText = (a) => [a.title, a.body, a.cue, a.scene, a.tags].filter(Boolean).join('｜')

export async function ensureEntryVectors(db, batch = 16) {
  const rows = db.prepare('SELECT id, title, gist, topics, scene, question, embed_hash, embedding FROM entries').all()
  const todo = []
  const out = new Map()
  for (const r of rows) {
    const text = entryText({ ...r, topics: (() => { try { return JSON.parse(r.topics) } catch { return [] } })() })
    const h = hash16(text)
    if (r.embed_hash === h && r.embedding) { out.set(r.id, JSON.parse(r.embedding)); continue }
    todo.push({ id: r.id, h, text })
  }
  if (!todo.length) return out
  for (let i = 0; i < todo.length; i += batch) {
    const chunk = todo.slice(i, i + batch)
    const vecs = await embed(chunk.map((x) => x.text))
    if (!vecs) return null
    const stmt = db.prepare('UPDATE entries SET embed_hash = ?, embedding = ? WHERE id = ?')
    chunk.forEach((x, j) => {
      const v = vecs[j].map((n) => Math.round(n * 1e4) / 1e4)
      stmt.run(x.h, JSON.stringify(v), x.id)
      out.set(x.id, v)
    })
  }
  return out
}

export async function ensureAnchorVectors(db, batch = 16) {
  const rows = db.prepare('SELECT id, title, body, cue, scene, tags, embed_hash, embedding FROM anchors').all()
  const todo = []
  const out = new Map()
  for (const r of rows) {
    const h = hash16(anchorText(r))
    if (r.embed_hash === h && r.embedding) { out.set(r.id, JSON.parse(r.embedding)); continue }
    todo.push({ id: r.id, h, text: anchorText(r) })
  }
  if (!todo.length) return out
  for (let i = 0; i < todo.length; i += batch) {
    const chunk = todo.slice(i, i + batch)
    const vecs = await embed(chunk.map((x) => x.text))
    if (!vecs) return null
    const stmt = db.prepare('UPDATE anchors SET embed_hash = ?, embedding = ? WHERE id = ?')
    chunk.forEach((x, j) => {
      const v = vecs[j].map((n) => Math.round(n * 1e4) / 1e4)
      stmt.run(x.h, JSON.stringify(v), x.id)
      out.set(x.id, v)
    })
  }
  return out
}

/** 凸组合：词面为主、语义为辅 */
export async function rerank(db, query, results, alpha = 0.3) {
  if (!results.length) return results
  const qv = await embed([query], { query: true })
  if (!qv) return results
  const [entryVecs, anchorVecs] = await Promise.all([ensureEntryVectors(db), ensureAnchorVectors(db)])
  if (!entryVecs || !anchorVecs) return results
  const scored = results.map((r) => {
    const v = (r.kind === 'anchor' ? anchorVecs : entryVecs).get(r.id)
    return { ...r, sem: v ? cosine(qv[0], v) : 0 }
  })
  const semVals = scored.map((x) => x.sem)
  const sMin = Math.min(...semVals)
  const sMax = Math.max(...semVals)
  const fVals = scored.map((x) => x.final)
  const fMin = Math.min(...fVals)
  const fMax = Math.max(...fVals)
  const norm = (v, min, max) => (max - min < 1e-9 ? 1 : (v - min) / (max - min))
  for (const x of scored) {
    x.final = (1 - alpha) * norm(x.final, fMin, fMax) + alpha * norm(x.sem, sMin, sMax)
  }
  scored.sort((a, b) => b.final - a.final)
  return scored
}
