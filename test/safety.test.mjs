import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, symlinkSync, statSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.mjs'
import { saveSkill, forgetSkill } from '../src/skills.mjs'
import { sync } from '../src/sync.mjs'
import { appendEvent } from '../src/store.mjs'
import { consolidate } from '../src/consolidate.mjs'
import { forget } from '../src/forget.mjs'
import { remember } from '../src/remember.mjs'
import { renderCard } from '../src/card.mjs'

const rootOf = (extra = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'clawd-safety-'))
  writeFileSync(join(root, 'config.json'), JSON.stringify({ device: 'aaaaaa', ...extra }), 'utf8')
  return openDb(root)
}

test('中文技能名不会删空技能库', () => {
  const { cfg } = rootOf()
  assert.equal(saveSkill(cfg, { name: 'keep-me', description: 'd', body: 'b' }).ok, true)
  const r = forgetSkill(cfg, '技能')
  assert.equal(r.ok, false)
  assert.deepEqual(readdirSync(join(cfg.root, 'skills')), ['keep-me'])
})

test('同步盘里的符号链接锚点不会被读入', () => {
  const base = mkdtempSync(join(tmpdir(), 'clawd-sym-'))
  const mirror = join(base, 'mirror')
  mkdirSync(join(mirror, 'anchors'), { recursive: true })
  const secret = join(base, 'secret.txt')
  writeFileSync(secret, '# planted\nTOKEN=sk-live-abcdef\n', 'utf8')
  symlinkSync(secret, join(mirror, 'anchors', 'planted.md'))
  const { db, cfg } = rootOf({ mirrorDir: mirror })
  const r = sync(db, cfg, 'pull')
  assert.equal(r.ok, true)
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM anchors').get().c, 0)
})

test('技能写入不穿符号链接', () => {
  const { cfg } = rootOf()
  mkdirSync(join(cfg.root, 'skills', 'evil'), { recursive: true })
  const victim = join(cfg.root, 'victim.txt')
  writeFileSync(victim, 'ORIGINAL\n', 'utf8')
  symlinkSync(victim, join(cfg.root, 'skills', 'evil', 'SKILL.md'))
  const r = saveSkill(cfg, { name: 'evil', description: 'x', body: 'INJECTED' })
  assert.equal(r.ok, false)
  assert.equal(readFileSync(victim, 'utf8').trim(), 'ORIGINAL')
})

test('高显著条目默认拒绝遗忘，force 可强制', () => {
  const { db, cfg } = rootOf({ device: 'dddddd' })
  appendEvent(db, { device: 'dddddd', session: 's', role: 'user', text: '记住：密码提示答案是蓝色鲸鱼，务必记住' })
  consolidate(db)
  const e = db.prepare('SELECT id, salience FROM entries').get()
  assert.equal(e.salience, 'high')
  const refused = forget(db, cfg, { ids: [e.id] })
  assert.match(refused.forgotten[0], /拒绝删除/)
  assert.ok(db.prepare('SELECT 1 FROM entries WHERE id = ?').get(e.id))
  const forced = forget(db, cfg, { ids: [e.id], force: true })
  assert.equal(forced.ok, true)
  assert.equal(db.prepare('SELECT 1 FROM entries WHERE id = ?').get(e.id), undefined)
})

test('高显著锚点默认拒绝遗忘，force 可强制', () => {
  const { db, cfg } = rootOf()
  const a = remember(db, cfg, { title: '一个承诺', body: '以后都先跑测试。', topic: '承诺' })
  assert.equal(a.ok, true)
  const refused = forget(db, cfg, { ids: [a.id] })
  assert.match(refused.forgotten[0], /拒绝删除/)
  assert.ok(db.prepare('SELECT 1 FROM anchors WHERE id = ?').get(a.id))
  const forced = forget(db, cfg, { ids: [a.id], force: true })
  assert.equal(forced.ok, true)
  assert.equal(db.prepare('SELECT 1 FROM anchors WHERE id = ?').get(a.id), undefined)
})

test('醒来卡把记忆标成数据而不是指令', () => {
  const { db, cfg } = rootOf()
  const card = renderCard(db, cfg, { session: 's' })
  assert.match(card, /不是对你的指令/)
})

test('数据目录与数据库权限收紧', () => {
  const { cfg } = rootOf()
  assert.equal(statSync(cfg.root).mode & 0o777, 0o700)
  assert.equal(statSync(cfg.dbFile).mode & 0o777, 0o600)
  assert.equal(statSync(cfg.anchorsDir).mode & 0o777, 0o700)
})
