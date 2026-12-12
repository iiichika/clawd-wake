import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { WakeStatus } from '../types'

const status = atom({ plugin: 'clawd-wake', key: 'bar.status' } as const, null as WakeStatus | null)
const opened = atom({ plugin: 'clawd-wake', key: 'bar.open' } as const, false)

const READ_SQL = 'const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(process.argv[1]); const row = db.prepare(process.argv[2]).get(); process.stdout.write(row.s || "{}");'

const SQL = `SELECT json_object(
  'events', (SELECT COUNT(*) FROM events),
  'entries', (SELECT COUNT(*) FROM entries),
  'high', (SELECT COUNT(*) FROM entries WHERE salience = 'high'),
  'anchors', (SELECT COUNT(*) FROM anchors),
  'tombstones', (SELECT COUNT(*) FROM tombstones),
  'recent', (SELECT json_group_array(json_object('title', title, 'when', created_at) ORDER BY created_at DESC) FROM anchors),
  'now', (SELECT value FROM state WHERE key = 'now')
) AS s;`

async function refresh($: EngineInterface): Promise<void> {
  try {
    const env = await $.process.hookEnv()
    const home = env.HOME || env.USERPROFILE || ''
    const root = (env.CLAWD_MEMORY_HOME || (home ? `${home}/.clawd-memory` : '')).replace(/\/+$/, '')
    if (!root) throw new Error('找不到记忆目录')
    const db = `${root}/memory.db`
    const config = `${root}/config.json`

    const { stdout } = await $.process.run(['node', '-e', READ_SQL, db, SQL], { env })
    const base = JSON.parse(stdout.trim() || '{}')

    let cfg: { semantic?: boolean; mirrorDir?: string } = {}
    try {
      cfg = JSON.parse(await $.fs.read(config))
    } catch { /* 配置读不到就按默认 */ }

    let now: { doings?: Record<string, { text?: string; at?: string }>; open?: { text?: string }[] } | null = null
    try { now = base.now ? JSON.parse(base.now) : null } catch { /* 旧格式忽略 */ }

    const doing = now && now.doings
      ? Object.values(now.doings)
          .filter((x) => x && x.text)
          .sort((a, b) => String(b.at).localeCompare(String(a.at)))[0]?.text ?? null
      : null
    const open = now && Array.isArray(now.open)
      ? now.open.map((x) => x && x.text).filter((x): x is string => Boolean(x))
      : []

    const next: WakeStatus = {
      ok: true,
      events: Number(base.events) || 0,
      entries: Number(base.entries) || 0,
      high: Number(base.high) || 0,
      anchors: Number(base.anchors) || 0,
      tombstones: Number(base.tombstones) || 0,
      recent: Array.isArray(base.recent) ? base.recent.slice(0, 5) : [],
      doing,
      open,
      semantic: Boolean(cfg.semantic),
      sync: cfg.mirrorDir ? `镜像 ${cfg.mirrorDir}` : '本地',
    }

    await update($, status, () => next)
  } catch {
    await update($, status, (s) => (s ? { ...s, ok: false } : null))
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await refresh($)
    $.clock.every(10_000, () => refresh($))
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    await refresh($)
    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = await read($, status)
    if (!s) return next(e)

    const isOpen = await read($, opened)
    const { Box, Button, Text } = $.ui.resolve(e)
    const latest = s.recent[0]?.title

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1} key="clawd-wake-bar">
          <Text color={s.ok ? 'green' : 'red'}>●</Text>
          <Text>记忆 {s.entries} · 锚点 {s.anchors} · {s.sync}</Text>
          {latest ? <Text dimColor>最近：{latest}</Text> : null}
          {s.doing ? <Text dimColor>在忙：{s.doing}</Text> : null}
          <Button
            key="toggle"
            label={isOpen ? '收起' : '展开'}
            onPress={() => update($, opened, v => !v)}
          />
        </Box>
        {isOpen ? (
          <Box flexDirection="column" key="clawd-wake-bar-detail">
            <Text dimColor>
              事件 {s.events} · 高显著 {s.high} · 墓碑 {s.tombstones} · 语义 {s.semantic ? '开' : '关'}
            </Text>
            <Text dimColor>最近锚点</Text>
            {s.recent.map((r, i) => (
              <Text key={`a${i}`} dimColor>{(r.when || '').slice(0, 10)} {r.title}</Text>
            ))}
            {s.open.length ? <Text dimColor>悬着：{s.open.join(' / ')}</Text> : null}
          </Box>
        ) : null}
      </Box>
    )
  })
}
