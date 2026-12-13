import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.mjs'
import { appendEvent } from '../src/store.mjs'
import { consolidate } from '../src/consolidate.mjs'
import { recall } from '../src/indexer.mjs'
import { remember } from '../src/remember.mjs'
import { forget } from '../src/forget.mjs'
import { push, pull, sync } from '../src/sync.mjs'
import { saveSkill, forgetSkill } from '../src/skills.mjs'
import { addOpen, closeOpen, viewNow } from '../src/now.mjs'
import { readFileSync } from 'node:fs'

function rootWith(device, mirror) {
  const root = mkdtempSync(join(tmpdir(), 'clawd-sync-'))
  writeFileSync(join(root, 'config.json'), JSON.stringify({ name: device, device, mirrorDir: mirror }), 'utf8')
  return openDb(root)
}

test('两台设备经文件夹同步事件、锚点、墓碑、技能', () => {
  const mirror = mkdtempSync(join(tmpdir(), 'clawd-mirror-'))
  const A = rootWith('aaaaaa', mirror)
  const B = rootWith('bbbbbb', mirror)

  appendEvent(A.db, { device: 'aaaaaa', session: 'sa', role: 'user', text: '记住：同步盘用同一条规则，先删再并' })
  consolidate(A.db)
  const anchor = remember(A.db, A.cfg, { title: '同步规则', body: '先删再并，后传。', topic: '杂项' })
  assert.equal(anchor.ok, true)
  assert.equal(saveSkill(A.cfg, { name: 'deploy-check', description: '部署前检查', body: '# 步骤\n1. npm test' }).ok, true)

  const p1 = push(A.db, A.cfg)
  assert.equal(p1.ok, true)
  const l1 = pull(B.db, B.cfg)
  assert.equal(l1.ok, true)
  assert.ok(l1.importedEvents >= 1)
  assert.ok(recall(B.db, '同步 规则', { limit: 5 }).results.some((x) => x.kind === 'anchor'))
  assert.ok(existsSync(join(B.cfg.root, 'skills', 'deploy-check', 'SKILL.md')))

  appendEvent(B.db, { device: 'bbbbbb', session: 'sb', role: 'user', text: '第二台机器上补一句：同步后要健身' })
  push(B.db, B.cfg)
  const l2 = pull(A.db, A.cfg)
  assert.equal(l2.ok, true)
  assert.ok(l2.importedEvents >= 1)
  const stats = A.db.prepare('SELECT COUNT(*) AS c FROM events').get().c
  assert.ok(stats >= 2)

  const f = forget(A.db, A.cfg, { ids: [anchor.id] })
  assert.equal(f.ok, true)
  push(A.db, A.cfg)
  pull(B.db, B.cfg)
  assert.equal(B.db.prepare('SELECT COUNT(*) AS c FROM anchors').get().c, 0, '墓碑应该传播')

  forgetSkill(A.cfg, 'deploy-check')
  push(A.db, A.cfg)
  pull(B.db, B.cfg)
  assert.equal(existsSync(join(B.cfg.root, 'skills', 'deploy-check')), false, '技能墓碑应该传播')

  const item = addOpen(A.db, '关掉之后不许被同步拉回来', { device: 'aaaaaa', session: 'sa' })
  push(A.db, A.cfg)
  pull(B.db, B.cfg)
  assert.equal(viewNow(B.db).open.length, 1)
  closeOpen(A.db, item.id)
  push(A.db, A.cfg)
  pull(B.db, B.cfg)
  assert.equal(viewNow(B.db).open.length, 0, '关闭状态应该传播')
})

test('首次 both 建目录并推送；双设备主档并集', () => {
  const base = mkdtempSync(join(tmpdir(), 'clawd-first-'))
  const mirror = join(base, 'mirror')
  const A = rootWith('aaaaaa', mirror)
  const B = rootWith('bbbbbb', mirror)

  remember(A.db, A.cfg, { title: 'A 的结论', body: 'A 写的。', topic: '杂项' })
  assert.equal(sync(A.db, A.cfg, 'both').ok, true)
  assert.equal(existsSync(join(mirror, 'main', 'MEMORY.md')), true)

  sync(B.db, B.cfg, 'both')
  remember(B.db, B.cfg, { title: 'B 的结论', body: 'B 写的。', topic: '杂项' })
  sync(B.db, B.cfg, 'both')
  sync(A.db, A.cfg, 'both')

  assert.match(readFileSync(A.cfg.mainFile, 'utf8'), /B 的结论/)
  assert.match(readFileSync(B.cfg.mainFile, 'utf8'), /A 的结论/)
})
