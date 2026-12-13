// 合并：先删（墓碑）→ 再并（并集）→ 后传。
import { copyFileSync, existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { parseIdLine } from './maindoc.mjs'

const LOG = '### 更新记录'

export function parseEntries(doc) {
  const lines = String(doc).split('\n')
  const head = lines.findIndex((l) => l.trim() === LOG)
  if (head < 0) return { lines, head: -1, end: -1, entries: [] }
  let end = lines.length
  for (let i = head + 1; i < lines.length; i += 1) {
    if (/^###\s/.test(lines[i]) || /^##\s/.test(lines[i])) { end = i; break }
  }
  const entries = []
  for (let i = head + 1; i < end; i += 1) {
    const line = String(lines[i])
    if (!line.startsWith('- ')) continue
    const parsed = parseIdLine(line)
    entries.push({ line: i, id: parsed ? parsed.id : `text:${line.trim()}`, text: line, keyless: !parsed })
  }
  return { lines, head, end, entries }
}

export function mergeMainDoc(docA, docB, { mark = '（改口）' } = {}) {
  const a = parseEntries(docA)
  const b = parseEntries(docB)
  if (a.head < 0) return { doc: docB || docA, added: b.entries.length, conflicts: 0 }
  if (b.head < 0) return { doc: docA, added: 0, conflicts: 0 }
  const map = new Map()
  for (const e of a.entries) map.set(e.id, [e.text])
  for (const e of b.entries) {
    if (!map.has(e.id)) { map.set(e.id, [e.text]); continue }
    const prev = map.get(e.id)
    if (!prev.includes(e.text)) prev.push(`${e.text} ${mark}`)
  }
  const out = [...a.entries.map((e) => e.text)]
  for (const [, texts] of map.entries()) for (const t of texts) if (!out.includes(t)) out.push(t)
  const lines = [...a.lines.slice(0, a.end)]
  for (const t of out) if (!a.entries.some((e) => e.text === t)) lines.push(t)
  return { doc: [...lines, ...a.lines.slice(a.end)].join('\n'), added: out.length - a.entries.length, conflicts: [...map.values()].filter((v) => v.length > 1).length }
}

export function mergeEvents(listA, listB) {
  const m = new Map()
  for (const e of listA) m.set(e.id, e)
  let added = 0
  for (const e of listB) if (!m.has(e.id)) { m.set(e.id, e); added += 1 }
  return { events: [...m.values()].sort((x, y) => Date.parse(x.ts) - Date.parse(y.ts)), added }
}

export function mergeAnchorDirs(dirA, dirB) {
  const a = new Set(existsSync(dirA) ? readdirSync(dirA).filter((f) => f.endsWith('.md')) : [])
  const b = existsSync(dirB) ? readdirSync(dirB).filter((f) => f.endsWith('.md')) : []
  let added = 0
  let conflicts = 0
  for (const f of b) {
    const src = join(dirB, f)
    const dst = join(dirA, f)
    // 同步盘里的符号链接不跟：避免把数据目录外的文件读进来
    if (lstatSync(src).isSymbolicLink()) continue
    if (existsSync(dst) && lstatSync(dst).isSymbolicLink()) continue
    if (a.has(f)) {
      if (readFileSync(dst, 'utf8') === readFileSync(src, 'utf8')) continue
      const alt = f.replace(/\.md$/, `-${basename(dirB).slice(0, 4)}.md`)
      if (!existsSync(join(dirA, alt))) { writeFileSync(join(dirA, alt), readFileSync(src, 'utf8')); added += 1; conflicts += 1 }
      continue
    }
    copyFileSync(src, dst)
    added += 1
  }
  return { added, conflicts }
}

export function applyTombstones(mainDoc, tombstones) {
  const dead = new Set((tombstones || []).map((t) => t.id))
  if (!dead.size) return { doc: mainDoc, removed: 0 }
  const lines = String(mainDoc).split('\n')
  const keep = lines.filter((l) => {
    if (!l.startsWith('- ')) return true
    const parsed = parseIdLine(l)
    return !(parsed && dead.has(parsed.id))
  })
  return { doc: keep.join('\n'), removed: lines.length - keep.length }
}
