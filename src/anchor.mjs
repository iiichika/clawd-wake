// 锚点（反思层）：一条一文件，便于直接读、直接带走。
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, chmodSync } from 'node:fs'
import { basename, join } from 'node:path'
import { ftsTerms } from './schema.mjs'
import { stampOf } from './time.mjs'

const idOf = (file) => `anc-${createHash('sha256').update(file).digest('hex').slice(0, 16)}`
export const anchorIdOf = idOf

export function anchorTerms(a) {
  return ftsTerms([a.title, a.body, a.topic, a.kind, a.cue, a.scene, a.tags].filter(Boolean).join('\n'))
}

export function saveAnchor(db, dir, { title, body, topic = '事件', kind = '事', cue = '', scene = '', tags = '', device = '', supersedes = '', session = '' }) {
  const t = String(title || '').trim()
  const b = String(body || '').trim()
  if (!t || !b) return { ok: false, reason: '标题与正文都不能为空' }
  mkdirSync(dir, { recursive: true })
  const now = new Date()
  const stamp = stampOf(now)
  const hash = createHash('sha256').update(t + b).digest('hex').slice(0, 16)
  const name = `${stamp}-${hash}-${t.replace(/[\\/:*?"<>|\s]/g, '-').slice(0, 24)}.md`
  const file = join(dir, name)
  if (existsSync(file)) return { ok: true, file, id: idOf(name), title: t, duplicated: true }
  const meta = [
    `> 记录于 ${now.toISOString()}`,
    `> 主题：${topic}`,
    `> 类别：${kind}`,
    tags ? `> 标签：${tags}` : '',
    cue ? `> 线索：${cue}` : '',
    scene ? `> 场景：${scene}` : '',
    session ? `> 会话：${session}` : '',
    device ? `> 设备：${device}` : '',
    supersedes ? `> 取代：${supersedes}` : '',
  ].filter(Boolean)
  writeFileSync(file, [`# ${t}`, '', ...meta, '', b, ''].join('\n'), 'utf8')
  try { chmodSync(file, 0o600) } catch { /* ignore */ }
  const row = {
    id: idOf(name), file: name, title: t, body: b, topic, kind, cue, scene, tags,
    created_at: now.toISOString(), supersedes,
  }
  db.prepare('INSERT OR REPLACE INTO anchors(id, file, title, body, topic, kind, cue, scene, tags, created_at, supersedes) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(row.id, row.file, row.title, row.body, row.topic, row.kind, row.cue, row.scene, row.tags, row.created_at, row.supersedes)
  db.prepare('DELETE FROM anchors_fts WHERE anchor_id = ?').run(row.id)
  db.prepare('INSERT INTO anchors_fts(anchor_id, terms) VALUES(?, ?)').run(row.id, anchorTerms(row))
  return { ok: true, file: name, id: row.id, title: t }
}

export function listAnchors(db, limit = 10) {
  return db.prepare('SELECT * FROM anchors ORDER BY created_at DESC LIMIT ?').all(limit)
}

export function getAnchor(db, id) {
  return db.prepare('SELECT * FROM anchors WHERE id = ?').get(id) || null
}

export function tombstoneAnchor(db, dir, id, why = 'forgotten') {
  const row = getAnchor(db, id)
  if (!row) return false
  const src = join(dir, row.file)
  if (existsSync(src)) {
    mkdirSync(join(dir, '_tombstoned'), { recursive: true })
    renameSync(src, join(dir, '_tombstoned', row.file))
  }
  db.prepare('DELETE FROM anchors WHERE id = ?').run(id)
  db.prepare('DELETE FROM anchors_fts WHERE anchor_id = ?').run(id)
  db.prepare('INSERT OR REPLACE INTO tombstones(id, why, at) VALUES(?,?,?)').run(id, why, new Date().toISOString())
  return true
}

/** 从磁盘补录数据库里没有的锚点文件（同步/手工放入后调用） */
export function importAnchorFiles(db, dir, { skipIds = null } = {}) {
  if (!existsSync(dir)) return { imported: 0 }
  const dead = skipIds || new Set(db.prepare('SELECT id FROM tombstones').all().map((r) => r.id))
  let imported = 0
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.md') || f.startsWith('_')) continue
    if (lstatSync(join(dir, f)).isSymbolicLink()) continue
    const id = idOf(f)
    if (dead.has(id)) continue
    if (db.prepare('SELECT 1 FROM anchors WHERE id = ?').get(id)) continue
    const raw = readFileSync(join(dir, f), 'utf8')
    const lines = raw.split('\n')
    const title = (lines.find((l) => l.startsWith('# ')) || '').slice(2).trim()
    if (!title) continue
    const meta = {}
    for (const l of lines.filter((x) => x.startsWith('> '))) {
      const m = l.slice(2).match(/^([^：:]+)[：:](.*)$/)
      if (m) meta[m[1].trim()] = m[2].trim()
    }
    const body = lines.filter((l) => l && !l.startsWith('#') && !l.startsWith('>')).join('\n').trim()
    const created = meta['记录于'] || new Date().toISOString()
    const row = {
      id, file: f, title, body,
      topic: meta['主题'] || '事件', kind: meta['类别'] || '事',
      cue: meta['线索'] || '', scene: meta['场景'] || '', tags: meta['标签'] || '',
      created_at: created, supersedes: meta['取代'] || '',
    }
    db.prepare('INSERT OR REPLACE INTO anchors(id, file, title, body, topic, kind, cue, scene, tags, created_at, supersedes) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(row.id, row.file, row.title, row.body, row.topic, row.kind, row.cue, row.scene, row.tags, row.created_at, row.supersedes)
    db.prepare('DELETE FROM anchors_fts WHERE anchor_id = ?').run(id)
    db.prepare('INSERT INTO anchors_fts(anchor_id, terms) VALUES(?, ?)').run(id, anchorTerms(row))
    imported += 1
  }
  return { imported }
}

export function copyAnchorFile(fromDir, toDir, file) {
  mkdirSync(toDir, { recursive: true })
  const dst = join(toDir, basename(file))
  if (existsSync(dst)) return false
  copyFileSync(join(fromDir, file), dst)
  return true
}
