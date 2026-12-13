import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.mjs'
import { remember } from '../src/remember.mjs'
import { setDoing, addOpen } from '../src/now.mjs'
import { queryWakeStatus } from '../src/status-query.mjs'

const hookScript = new URL('../src/hook-agy.mjs', import.meta.url).pathname

function runAgyHook(input, env) {
  return new Promise((resolve, reject) => {
    const child = spawn('node', ['--no-warnings', hookScript], {
      env: { ...process.env, WAKE_HOST: 'antigravity', WAKE_NO_BAR: '1', ...env },
    })
    let out = ''
    let err = ''
    child.stdout.on('data', (b) => { out += b })
    child.stderr.on('data', (b) => { err += b })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, out, err }))
    child.stdin.end(JSON.stringify(input))
  })
}

test('Antigravity SessionStart 注入醒来卡，PreInvocation 记录原话且不重复唤醒', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hachimi-agy-'))
  const env = { HACHIMI_MEMORY_HOME: root }

  const s1 = await runAgyHook({ hookEventName: 'SessionStart', conversationId: 'conv-1' }, env)
  assert.equal(s1.code, 0)
  const startOut = JSON.parse(s1.out)
  assert.equal(Array.isArray(startOut.injectSteps), true)
  assert.match(startOut.injectSteps[0].systemMessage.systemMessage, /【哈基米 · 醒来】/)

  const p0 = await runAgyHook({
    hookEventName: 'PreInvocation',
    invocationNum: 0,
    initialNumSteps: 1,
    conversationId: 'conv-1',
    lastUserInput: '<USER_REQUEST>\n记住：不要用公文汇报体\n</USER_REQUEST>\n<ADDITIONAL_METADATA>ignored</ADDITIONAL_METADATA>',
    cwd: '/tmp',
  }, env)
  assert.equal(p0.code, 0)
  const preOut = JSON.parse(p0.out)
  assert.deepEqual(preOut, { injectSteps: [], terminationBehavior: '' })

  // invocationNum > 0（工具返回后的续调）不应重复记入原话
  const p1 = await runAgyHook({
    hookEventName: 'PreInvocation',
    invocationNum: 1,
    initialNumSteps: 3,
    conversationId: 'conv-1',
    lastUserInput: '记住：不要用公文汇报体',
  }, env)
  assert.equal(p1.code, 0)

  const { db } = openDb(root)
  const rows = db.prepare('SELECT * FROM events').all()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].role, 'user')
  assert.equal(rows[0].text, '记住：不要用公文汇报体')
})

test('Antigravity Stop 解析 PLANNER_RESPONSE 并在截断时回读 transcript_full.jsonl', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hachimi-stop-'))
  const env = { HACHIMI_MEMORY_HOME: root }
  const tr = join(root, 'transcript.jsonl')
  const trFull = join(root, 'transcript_full.jsonl')

  writeFileSync(tr, [
    JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>测试截断</USER_REQUEST>' }),
    JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini', content: '截断预览', truncated_fields: ['content'] }),
  ].join('\n'), 'utf8')

  writeFileSync(trFull, [
    JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>测试截断</USER_REQUEST>' }),
    JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini', content: '这是来自 transcript_full 的完整回复正文。' }),
  ].join('\n'), 'utf8')

  const r1 = await runAgyHook({
    hookEventName: 'Stop',
    terminationReason: 'NO_TOOL_CALL',
    conversationId: 'conv-2',
    transcriptPath: tr,
  }, env)
  assert.equal(r1.code, 0)
  assert.deepEqual(JSON.parse(r1.out), { decision: 'allow' })

  const { db, cfg } = openDb(root)
  const rows = db.prepare("SELECT * FROM events WHERE role = 'assistant'").all()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].text, '这是来自 transcript_full 的完整回复正文。')

  remember(db, cfg, { title: '双端状态条就绪', body: '支持 CC 与 Antigravity', topic: '架构' })
  setDoing(db, '测试状态查询', { session: 'conv-2' })
  addOpen(db, '合并到 GitHub', { session: 'conv-2' })

  const snap = queryWakeStatus(root, { includeCard: true, session: 'conv-2' })
  assert.equal(snap.ok, true)
  assert.equal(snap.anchors, 1)
  assert.equal(snap.doing, '测试状态查询')
  assert.deepEqual(snap.open, ['合并到 GitHub'])
  assert.equal(snap.recent[0].title, '双端状态条就绪')
})
