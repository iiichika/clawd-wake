// 技能：数据目录里一份技能库，带墓碑；可提升到 ~/.claude/skills。
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { getState, setState } from './db.mjs'
import { parseFrontmatter } from './frontmatter.mjs'

export function slugify(name) {
  return String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
}

export function skillTombstones(cfg) {
  const file = join(cfg.root, 'state', 'skill-tombstones.json')
  if (existsSync(file)) {
    try { return JSON.parse(readFileSync(file, 'utf8')).map(String).filter(Boolean) } catch { return [] }
  }
  return []
}

export function saveSkillTombstones(cfg, list) {
  mkdirSync(join(cfg.root, 'state'), { recursive: true })
  const clean = [...new Set((list || []).map((x) => slugify(x)).filter(Boolean))]
  writeFileSync(join(cfg.root, 'state', 'skill-tombstones.json'), JSON.stringify(clean), 'utf8')
}

export function isTombstoned(cfg, name) {
  const slug = slugify(name)
  return skillTombstones(cfg).includes(slug)
}

export function saveSkill(cfg, { name, description, body }) {
  const slug = slugify(name)
  if (!slug) return { ok: false, reason: '技能名必须包含字母或数字' }
  if (isTombstoned(cfg, slug)) return { ok: false, reason: `「${slug}」已在墓碑里；要重立先把名字从 state/skill-tombstones.json 删掉` }
  const dir = join(cfg.root, 'skills', slug)
  if (existsSync(dir) && lstatSync(dir).isSymbolicLink()) return { ok: false, reason: '技能目录是符号链接，拒绝写入' }
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'SKILL.md')
  if (existsSync(file) && lstatSync(file).isSymbolicLink()) return { ok: false, reason: 'SKILL.md 是符号链接，拒绝写入' }
  const text = `---\nname: ${slug}\ndescription: ${String(description || '').replace(/\n/g, ' ')}\n---\n\n${String(body || '').trim()}\n`
  writeFileSync(file, text, 'utf8')
  try { chmodSync(file, 0o600) } catch { /* ignore */ }
  return { ok: true, name: slug, path: file }
}

export function listSkills(cfg) {
  const base = join(cfg.root, 'skills')
  if (!existsSync(base)) return []
  const out = []
  for (const name of readdirSync(base)) {
    const dir = join(base, name)
    if (lstatSync(dir).isSymbolicLink()) continue
    const file = join(dir, 'SKILL.md')
    if (!existsSync(file) || lstatSync(file).isSymbolicLink()) continue
    const fm = parseFrontmatter(readFileSync(file, 'utf8'))
    out.push({ name, description: fm.data.description || '', tombstoned: isTombstoned(cfg, name) })
  }
  return out
}

export function promoteSkill(cfg, name) {
  const slug = slugify(name)
  const src = join(cfg.root, 'skills', slug)
  if (!existsSync(join(src, 'SKILL.md'))) return { ok: false, reason: `没有技能「${slug}」` }
  if (isTombstoned(cfg, slug)) return { ok: false, reason: `「${slug}」在墓碑里` }
  const dst = join(homedir(), '.claude', 'skills', slug)
  if (existsSync(dst) && lstatSync(dst).isSymbolicLink()) return { ok: false, reason: '目标技能目录是符号链接，拒绝写入' }
  mkdirSync(dst, { recursive: true })
  cpSync(src, dst, { recursive: true, filter: (p) => !lstatSync(p).isSymbolicLink() })
  return { ok: true, name: slug, path: dst }
}

export function forgetSkill(cfg, name, why = 'forgotten') {
  const slug = slugify(name)
  if (!slug) return { ok: false, reason: '技能名必须包含字母或数字' }
  const dir = join(cfg.root, 'skills', slug)
  if (existsSync(dir) && lstatSync(dir).isSymbolicLink()) return { ok: false, reason: '技能目录是符号链接，拒绝删除' }
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  const list = skillTombstones(cfg)
  if (!list.includes(slug)) list.push(slug)
  saveSkillTombstones(cfg, list)
  return { ok: true, name: slug, why }
}

export function markSkillUsed(db, name) {
  const usage = getState(db, 'skill-usage') || {}
  usage[slugify(name)] = new Date().toISOString()
  setState(db, 'skill-usage', usage)
  return { ok: true, name: slugify(name), usedAt: usage[slugify(name)] }
}
