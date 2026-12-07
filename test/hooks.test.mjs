import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.mjs'

const script = (name) => new URL(`../src/${name}`, import.meta.url).pathname

function run(scriptPath, input, env) {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [scriptPath], { env: { ...process.env, ...env } })
    let out = ''
    let err = ''
    child.stdout.on('data', (b) => { out += b })
    child.stderr.on('data', (b) => { err += b })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, out, err }))
    child.stdin.end(JSON.stringify(input))
  })
}

test('UserPromptSubmit 记录事件，SessionStart 输出醒来卡', async () => {
  const root = mkdtempSync(join(tmpdir(), 'clawd-hook-'))
  const env = { CLAWD_MEMORY_HOME: root }
  const r1 = await run(script('hook-user.mjs'), { session_id: 's1', prompt: '记住：以后先读记忆再回答', cwd: '/tmp' }, env)
  assert.equal(r1.code, 0)

  const { db, cfg } = openDb(root)
  const rows = db.prepare('SELECT * FROM events').all()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].role, 'user')

  const r2 = await run(script('hook-wake.mjs'), { session_id: 's1' }, env)
  assert.equal(r2.code, 0)
  const payload = JSON.parse(r2.out)
  assert.equal(payload.hookSpecificOutput.hookEventName, 'SessionStart')
  assert.match(payload.hookSpecificOutput.additionalContext, /Clawd/)
  assert.match(payload.hookSpecificOutput.additionalContext, /先读记忆/)
})

test('Stop 从未尾取助手文本并去重', async () => {
  const root = mkdtempSync(join(tmpdir(), 'clawd-stop-'))
  const env = { CLAWD_MEMORY_HOME: root }
  const transcript = join(root, 't.jsonl')
  writeFileSync(transcript, [
    JSON.stringify({ type: 'user', message: { role: 'user', content: '开始吧' } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '结论：先跑测试。' }] } }),
  ].join('\n'), 'utf8')

  const r1 = await run(script('hook-stop.mjs'), { session_id: 's1', transcript_path: transcript }, env)
  assert.equal(r1.code, 0)
  const r2 = await run(script('hook-stop.mjs'), { session_id: 's1', transcript_path: transcript }, env)
  assert.equal(r2.code, 0)

  const { db } = openDb(root)
  const rows = db.prepare("SELECT * FROM events WHERE role = 'assistant'").all()
  assert.equal(rows.length, 1)
  assert.match(rows[0].text, /先跑测试/)
})
