// 同步：push 只写自己的目录；pull 先删（墓碑）再并（并集）。
// 不共享任何可写文件，冲突在结构上就不存在。
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { importAnchorFiles, anchorIdOf } from './anchor.mjs'
import { consolidate } from './consolidate.mjs'
import { setState } from './db.mjs'
import { mergeAnchorDirs, mergeMainDoc, applyTombstones } from './merge.mjs'
import { ensureMainDoc } from './maindoc.mjs'
import { mergeNow, readClosed, readNow } from './now.mjs'
import { allDays, allDevices, eventsOfDay, importEvents, normalizeEvent } from './store.mjs'
import { skillTombstones, saveSkillTombstones, slugify } from './skills.mjs'

const CHUNK = 16 * 1024 * 1024

function writeAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, file)
}

function readJsonl(file) {
  if (!existsSync(file)) return []
  const out = []
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try { out.push(JSON.parse(line)) } catch { /* 坏行忽略 */ }
  }
  return out
}

function dirsOf(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.isSymbolicLink()).map((d) => d.name)
}

function filesOf(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile() && !d.isSymbolicLink()).map((d) => d.name)
}

const copyTree = (src, dst) => cpSync(src, dst, { recursive: true, filter: (p) => !lstatSync(p).isSymbolicLink() })

export function syncStatus(cfg) {
  const file = join(cfg.root, 'state', 'last-sync.json')
  if (!existsSync(file)) return { pullAt: null, pushAt: null }
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return { pullAt: null, pushAt: null } }
}

function markSync(cfg, key) {
  const file = join(cfg.root, 'state', 'last-sync.json')
  const cur = syncStatus(cfg)
  const next = { ...cur, [key]: new Date().toISOString() }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(next, null, 2), 'utf8')
  return next
}

function allTombstones(db) {
  return db.prepare('SELECT id, why, at FROM tombstones').all()
}

export function push(db, cfg) {
  if (!cfg.mirrorDir) return { ok: false, reason: '未配置 mirrorDir（在 config.json 里填一个同步文件夹）' }
  const m = cfg.mirrorDir
  mkdirSync(m, { recursive: true })
  let files = 0

  for (const day of allDays(db, cfg.device)) {
    const evs = eventsOfDay(db, cfg.device, day)
    if (!evs.length) continue
    const lines = evs.map((e) => JSON.stringify(e))
    const body = lines.join('\n') + '\n'
    const base = join(m, 'events', cfg.device, `${day}.jsonl`)
    if (Buffer.byteLength(body) <= CHUNK) {
      writeAtomic(base, body)
      for (const f of filesOf(join(m, 'events', cfg.device))) {
        if (f.startsWith(`${day}-`) && f.endsWith('.jsonl')) rmSync(join(m, 'events', cfg.device, f), { force: true })
      }
    } else {
      rmSync(base, { force: true })
      const chunks = []
      let cur = []
      let size = 0
      for (const line of lines) {
        if (cur.length && size + line.length > CHUNK) { chunks.push(cur); cur = []; size = 0 }
        cur.push(line)
        size += line.length
      }
      if (cur.length) chunks.push(cur)
      chunks.forEach((c, i) => writeAtomic(join(m, 'events', cfg.device, `${day}-${String(i + 1).padStart(4, '0')}.jsonl`), c.join('\n') + '\n'))
    }
    files += 1
  }

  ensureMainDoc(cfg)
  let local = readFileSync(cfg.mainFile, 'utf8')
  const remoteMain = join(m, 'main', 'MEMORY.md')
  if (existsSync(remoteMain)) {
    const merged = mergeMainDoc(local, readFileSync(remoteMain, 'utf8'))
    if (merged.added > 0) local = merged.doc
  }
  local = applyTombstones(local, allTombstones(db)).doc
  writeFileSync(cfg.mainFile, local, 'utf8')
  writeAtomic(remoteMain, local)
  // 主档没有 etag：写后回读，少了我们写的行就留一份冲突副本
  let conflicts = 0
  try {
    const back = readFileSync(remoteMain, 'utf8')
    const mine = local.split('\n').filter((l) => /^- \d{4}-\d{2}-\d{2}：/.test(l))
    const lost = mine.filter((l) => !back.includes(l))
    if (lost.length) {
      conflicts = lost.length
      writeAtomic(join(cfg.root, 'backups', `conflict-main-${Date.now()}.md`), local)
    }
  } catch { /* 回读失败不算冲突 */ }
  files += 1

  mkdirSync(join(m, 'anchors'), { recursive: true })
  const dead = new Set(allTombstones(db).map((t) => t.id))
  for (const f of filesOf(join(m, 'anchors'))) {
    if (f.endsWith('.md') && dead.has(anchorIdOf(f))) rmSync(join(m, 'anchors', f), { force: true })
  }
  for (const f of filesOf(cfg.anchorsDir)) {
    if (!f.endsWith('.md')) continue
    if (dead.has(anchorIdOf(f))) {
      rmSync(join(m, 'anchors', f), { force: true })
      continue
    }
    const dst = join(m, 'anchors', f)
    if (!existsSync(dst)) { cpSync(join(cfg.anchorsDir, f), dst); files += 1 }
  }

  writeAtomic(join(m, 'state', 'now', `${cfg.device}.json`), JSON.stringify(readNow(db)))
  writeAtomic(join(m, 'state', 'now-closed', `${cfg.device}.json`), JSON.stringify(readClosed(db)))
  writeAtomic(join(m, 'state', 'tombstones', `${cfg.device}.jsonl`), allTombstones(db).map((t) => JSON.stringify(t)).join('\n') + '\n')
  writeAtomic(join(m, 'state', 'skill-tombstones', `${cfg.device}.json`), JSON.stringify(skillTombstones(cfg)))

  const skillBase = join(cfg.root, 'skills')
  for (const name of dirsOf(skillBase)) {
    copyTree(join(skillBase, name), join(m, 'skills', name))
    files += 1
  }

  const sync = markSync(cfg, 'pushAt')
  writeAtomic(join(m, 'state', 'last-sync', `${cfg.device}.json`), JSON.stringify(sync, null, 2))
  return { ok: true, direction: 'push', files, conflicts, at: sync.pushAt }
}

export function pull(db, cfg) {
  if (!cfg.mirrorDir) return { ok: false, reason: '未配置 mirrorDir（在 config.json 里填一个同步文件夹）' }
  const m = cfg.mirrorDir
  if (!existsSync(m)) return { ok: false, reason: `同步目录不存在：${m}` }
  let importedEvents = 0
  let importedAnchors = 0
  let removed = 0

  // 1 先删：所有设备的墓碑
  const tombstones = []
  for (const f of filesOf(join(m, 'state', 'tombstones'))) {
    if (!f.endsWith('.jsonl')) continue
    tombstones.push(...readJsonl(join(m, 'state', 'tombstones', f)))
  }
  const dead = new Set(tombstones.map((t) => t.id))
  if (dead.size) {
    for (const id of dead) {
      const e = db.prepare('SELECT id FROM entries WHERE id = ?').get(id)
      if (e) {
        db.prepare('DELETE FROM entries WHERE id = ?').run(id)
        db.prepare('DELETE FROM entries_fts WHERE entry_id = ?').run(id)
        db.prepare('INSERT OR REPLACE INTO tombstones(id, why, at) VALUES(?,?,?)').run(id, 'sync', new Date().toISOString())
        removed += 1
        continue
      }
      const a = db.prepare('SELECT id, file FROM anchors WHERE id = ?').get(id)
      if (a) {
        const src = join(cfg.anchorsDir, a.file)
        if (existsSync(src)) {
          mkdirSync(join(cfg.anchorsDir, '_tombstoned'), { recursive: true })
          renameSync(src, join(cfg.anchorsDir, '_tombstoned', a.file))
        }
        db.prepare('DELETE FROM anchors WHERE id = ?').run(id)
        db.prepare('DELETE FROM anchors_fts WHERE anchor_id = ?').run(id)
        db.prepare('INSERT OR REPLACE INTO tombstones(id, why, at) VALUES(?,?,?)').run(id, 'sync', new Date().toISOString())
        removed += 1
      }
    }
  }

  // 2 再并：事件
  const all = []
  for (const dev of dirsOf(join(m, 'events'))) {
    const files = filesOf(join(m, 'events', dev)).filter((f) => f.endsWith('.jsonl'))
    const byDay = new Map()
    for (const f of files) {
      const match = f.match(/^(\d{4}-\d{2}-\d{2})(?:-(\d{4}))?\.jsonl$/)
      if (!match) continue
      const g = byDay.get(match[1]) || { base: null, chunks: [] }
      if (match[2]) g.chunks.push(f)
      else g.base = f
      byDay.set(match[1], g)
    }
    for (const g of byDay.values()) {
      const list = g.base ? [g.base] : g.chunks.sort()
      for (const f of list) all.push(...readJsonl(join(m, 'events', dev, f)))
    }
  }
  if (all.length) importedEvents = importEvents(db, all.map(normalizeEvent)).added

  // 3 主档并集
  const remoteMain = join(m, 'main', 'MEMORY.md')
  if (existsSync(remoteMain)) {
    ensureMainDoc(cfg)
    const local = readFileSync(cfg.mainFile, 'utf8')
    const merged = mergeMainDoc(local, readFileSync(remoteMain, 'utf8'))
    const doc = applyTombstones(merged.added || merged.conflicts ? merged.doc : local, allTombstones(db)).doc
    if (doc !== local) writeFileSync(cfg.mainFile, doc, 'utf8')
  }

  // 4 锚点并集（墓碑挡住的文件不再回魂）
  if (existsSync(join(m, 'anchors'))) {
    mergeAnchorDirs(cfg.anchorsDir, join(m, 'anchors'))
    importedAnchors = importAnchorFiles(db, cfg.anchorsDir, { skipIds: dead }).imported
    const tombDir = join(cfg.anchorsDir, '_tombstoned')
    for (const f of filesOf(cfg.anchorsDir)) {
      if (f.endsWith('.md') && dead.has(anchorIdOf(f))) {
        mkdirSync(tombDir, { recursive: true })
        renameSync(join(cfg.anchorsDir, f), join(tombDir, f))
      }
    }
  }

  // 5 情境合并（closed 先收，避免已关掉的事被别的设备拉回来）
  const closed = new Map()
  for (const f of filesOf(join(m, 'state', 'now-closed'))) {
    if (!f.endsWith('.json')) continue
    try {
      for (const x of JSON.parse(readFileSync(join(m, 'state', 'now-closed', f), 'utf8'))) if (x && x.id) closed.set(x.id, x)
    } catch { /* ignore */ }
  }
  for (const x of readClosed(db)) closed.set(x.id, x)
  if (closed.size) setState(db, 'now-closed', [...closed.values()].slice(-500))
  const remotes = []
  for (const f of filesOf(join(m, 'state', 'now'))) {
    if (!f.endsWith('.json')) continue
    try { remotes.push(JSON.parse(readFileSync(join(m, 'state', 'now', f), 'utf8'))) } catch { /* ignore */ }
  }
  if (remotes.length) setState(db, 'now', mergeNow(readNow(db), remotes, new Set(closed.keys())))

  // 6 技能：墓碑挡住回魂
  const tomb = new Set(skillTombstones(cfg))
  for (const f of filesOf(join(m, 'state', 'skill-tombstones'))) {
    if (!f.endsWith('.json')) continue
    try { for (const name of JSON.parse(readFileSync(join(m, 'state', 'skill-tombstones', f), 'utf8'))) tomb.add(slugify(name)) } catch { /* ignore */ }
  }
  saveSkillTombstones(cfg, [...tomb])
  for (const name of tomb) rmSync(join(cfg.root, 'skills', name), { recursive: true, force: true })
  if (existsSync(join(m, 'skills'))) {
    for (const name of dirsOf(join(m, 'skills'))) {
      if (tomb.has(name)) continue
      const dst = join(cfg.root, 'skills', name)
      if (existsSync(dst) && lstatSync(dst).isSymbolicLink()) continue
      copyTree(join(m, 'skills', name), dst)
    }
  }

  // 7 增量巩固
  const consolidated = consolidate(db)

  const sync = markSync(cfg, 'pullAt')
  return { ok: true, direction: 'pull', importedEvents, importedAnchors, removed, consolidated, at: sync.pullAt }
}

export function sync(db, cfg, direction = 'both') {
  if (direction === 'pull') return pull(db, cfg)
  if (direction === 'push') return push(db, cfg)
  const p = pull(db, cfg)
  if (!p.ok) {
    // 首次同步时镜像目录还不存在：pull 报「目录不存在」，仍然要把本地推上去
    if (!String(p.reason || '').includes('同步目录不存在')) return p
    const s = push(db, cfg)
    return { ok: s.ok, direction: 'both', pull: p, push: s, firstPush: true }
  }
  const s = push(db, cfg)
  return { ok: s.ok, direction: 'both', pull: p, push: s }
}
