import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.mjs'
import { appendEvent, eventStats } from '../src/store.mjs'
import { consolidate, loadEntries } from '../src/consolidate.mjs'
import { recall, openItem } from '../src/indexer.mjs'
import { remember } from '../src/remember.mjs'
import { forget } from '../src/forget.mjs'
import { addOpen, setDoing, viewNow, closeOpen } from '../src/now.mjs'
import { renderCard } from '../src/card.mjs'

const root = () => mkdtempSync(join(tmpdir(), 'clawd-core-'))

test('事件 → 条目 → 检索 → 锚点', () => {
  const { db, cfg } = openDb(root())
  appendEvent(db, { device: cfg.device, session: 's1', role: 'user', text: '记住：以后部署前先跑 npm test，不要再漏了' })
  appendEvent(db, { device: cfg.device, session: 's1', role: 'assistant', text: '结论：部署流程第一步是 npm test，实测能挡住低级错误。' })
  appendEvent(db, { device: cfg.device, session: 's1', role: 'user', text: '另外把猫粮记一下，周三买' })

  const c = consolidate(db)
  assert.equal(c.created, 1)
  const entries = loadEntries(db)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].salience, 'high')
  assert.match(entries[0].title, /部署|记住|猫粮/)

  const r = recall(db, '部署 测试', { limit: 5 })
  assert.ok(r.results.length > 0, '应该能翻到条目')
  assert.equal(r.results[0].kind, 'entry')

  const rem = remember(db, cfg, { title: '部署前先跑测试', body: '千夏要求：部署前必须 npm test。', topic: '规则', cue: '部署 测试' })
  assert.equal(rem.ok, true)
  assert.ok(existsSync(join(cfg.anchorsDir, rem.file)))
  assert.match(readFileSync(cfg.mainFile, 'utf8'), /部署前先跑测试/)

  const r2 = recall(db, '部署', { limit: 5 })
  assert.ok(r2.results.some((x) => x.kind === 'anchor'), '锚点应该被检索到')
  const opened = openItem(db, rem.id)
  assert.equal(opened.kind, 'anchor')
})

test('遗忘立墓碑并从索引移除', () => {
  const { db, cfg } = openDb(root())
  appendEvent(db, { device: cfg.device, session: 's1', role: 'user', text: '这条以后不要了，删掉它' })
  consolidate(db)
  const id = loadEntries(db)[0].id
  const r = forget(db, cfg, { ids: [id] })
  assert.equal(r.ok, true)
  assert.equal(loadEntries(db).length, 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM tombstones').get().c, 1)
})

test('整库重建不会让已遗忘的条目复生', () => {
  const { db, cfg } = openDb(root())
  appendEvent(db, { device: cfg.device, session: 's1', role: 'user', text: '这条要被彻底忘掉，重建也不许回来' })
  consolidate(db)
  const id = loadEntries(db)[0].id
  forget(db, cfg, { ids: [id] })
  consolidate(db, { rebuild: true })
  assert.equal(loadEntries(db).length, 0)
})

test('状态与醒来卡', () => {
  const { db, cfg } = openDb(root())
  appendEvent(db, { device: cfg.device, session: 's1', role: 'user', text: '帮我看看这个插件的记忆结构' })
  setDoing(db, '整理 Clawd Wake 的结构', { device: cfg.device, session: 's1' })
  const item = addOpen(db, '还要补同步测试', { device: cfg.device, session: 's1' })
  const v = viewNow(db, 's1')
  assert.equal(v.doing.text, '整理 Clawd Wake 的结构')
  assert.equal(v.open.length, 1)
  const card = renderCard(db, cfg, { session: 's1' })
  assert.match(card, /Clawd/)
  assert.match(card, /整理 Clawd Wake 的结构/)
  assert.match(card, /还要补同步测试/)
  assert.equal(closeOpen(db, item.id), 1)
  assert.equal(viewNow(db, 's1').open.length, 0)
})

test('事件幂等与统计', () => {
  const { db, cfg } = openDb(root())
  const a = appendEvent(db, { device: cfg.device, session: 's1', role: 'user', text: '第一句' })
  const b = appendEvent(db, { device: cfg.device, session: 's1', role: 'user', text: '第二句' })
  assert.notEqual(a.id, b.id)
  assert.equal(eventStats(db).events, 2)
})
