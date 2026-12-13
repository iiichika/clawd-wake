import { readFileSync } from 'node:fs'
import { SidecarApp, Response } from 'sidecar_sdk'
import { dataRoot } from '../../src/paths.mjs'
import { openDb } from '../../src/db.mjs'
import { consolidate } from '../../src/consolidate.mjs'
import { queryWakeStatus } from '../../src/status-query.mjs'
import { autoStartBarIfEnabled, barStatus, resetBarPosition, toggleBar } from '../../src/floating-bar.mjs'

process.env.WAKE_HOST = process.env.WAKE_HOST || 'antigravity'

const app = new SidecarApp()
const html = () => new Response(readFileSync(new URL('./index.html', import.meta.url), 'utf8'), {
  contentType: 'text/html; charset=utf-8',
  headers: { 'Cache-Control': 'no-store' },
})

function snapshot(data) {
  const root = dataRoot()
  const session = String((data && data.conversationId) || app.config.conversationId || '')
  return {
    ...queryWakeStatus(root, { includeCard: true, session }),
    floatingBar: barStatus(root),
  }
}

app.page('/', html)
app.api('/api/state', (data) => snapshot(data), 'GET')
app.api('/api/state', (data) => snapshot(data), 'POST')

app.api('/api/bar/toggle', (data) => {
  const root = dataRoot()
  toggleBar(root, { hostPid: process.ppid })
  return snapshot(data)
}, 'POST')

app.api('/api/bar/reset', (data) => {
  const root = dataRoot()
  resetBarPosition(root)
  return snapshot(data)
}, 'POST')

app.api('/api/consolidate', (data) => {
  const root = dataRoot()
  const { db } = openDb(root)
  consolidate(db)
  return snapshot(data)
}, 'POST')

await app.run()
autoStartBarIfEnabled(dataRoot(), { hostPid: process.ppid })
