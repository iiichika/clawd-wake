import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.mjs'

const bin = new URL('../src/mcp.mjs', import.meta.url).pathname

function rpc(child, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), 5000)
    const onData = (buf) => {
      for (const line of buf.toString().split('\n')) {
        if (!line.trim()) continue
        let msg
        try { msg = JSON.parse(line) } catch { continue }
        if (msg.id === payload.id) {
          clearTimeout(timer)
          child.stdout.off('data', onData)
          resolve(msg)
        }
      }
    }
    child.stdout.on('data', onData)
    child.stdin.write(JSON.stringify(payload) + '\n')
  })
}

test('MCP 握手、工具列表与记忆往返', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hachimi-mcp-'))
  const child = spawn('node', [bin], { env: { ...process.env, HACHIMI_MEMORY_HOME: root }, stdio: ['pipe', 'pipe', 'pipe'] })
  try {
    const init = await rpc(child, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })
    assert.equal(init.result.serverInfo.name, 'hachimi-wake')

    const list = await rpc(child, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const names = list.result.tools.map((t) => t.name)
    assert.ok(names.includes('mem_recall'))
    assert.ok(names.includes('mem_remember'))
    assert.ok(names.includes('mem_sync'))
    assert.ok(names.includes('mem_bar'))

    const rem = await rpc(child, {
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'mem_remember', arguments: { title: '测试锚点', body: '这段记忆应该能被检索回来。', topic: '测试' } },
    })
    const remPayload = JSON.parse(rem.result.content[0].text)
    assert.equal(remPayload.ok, true)

    const rec = await rpc(child, {
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'mem_recall', arguments: { query: '测试 锚点' } },
    })
    const recPayload = JSON.parse(rec.result.content[0].text)
    assert.ok(recPayload.results.some((x) => x.title.includes('测试锚点')))
  } finally {
    child.kill()
  }
})
