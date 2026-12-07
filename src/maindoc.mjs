// 主档：只追加，不改旧行；行 id = [#<设备>-xNNN]，断网可写、可并集。
import { existsSync, chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { getState, setState } from './db.mjs'

const LOG = '### 更新记录'
const ID_RE = /\[#([a-z0-9]{1,8})-x(\d{3,})\]/g

export function parseIdLine(line) {
  const m = String(line).match(/\[#([a-z0-9]{1,8})-x(\d{3,})\]\s*$/)
  if (!m) return null
  return { device: m[1], num: Number(m[2]), id: `${m[1]}-x${m[2]}` }
}

export function locateLog(lines) {
  const h = lines.findIndex((l) => l.trim() === LOG)
  if (h < 0) return null
  let end = lines.length
  for (let i = h + 1; i < lines.length; i += 1) {
    if (/^###\s/.test(lines[i]) || /^##\s/.test(lines[i])) { end = i; break }
  }
  return { head: h, end }
}

export function ensureMainDoc(cfg) {
  if (existsSync(cfg.mainFile)) return cfg.mainFile
  mkdirSync(dirname(cfg.mainFile), { recursive: true })
  writeFileSync(cfg.mainFile, [
    `# ${cfg.name} · 记忆主档`,
    '',
    '## 规则',
    '',
    '## 五、当前状态与更新记录',
    '',
    LOG,
    '',
  ].join('\n'), 'utf8')
  try { chmodSync(cfg.mainFile, 0o600) } catch { /* ignore */ }
  return cfg.mainFile
}

function nextItemId(db, mainText, device) {
  let maxDoc = 0
  for (const m of String(mainText).matchAll(ID_RE)) {
    if (m[1] !== device) continue
    const n = Number(m[2])
    if (Number.isFinite(n) && n > maxDoc) maxDoc = n
  }
  const persisted = Number(getState(db, `counter:${device}`)) || 0
  const next = Math.max(maxDoc, persisted) + 1
  setState(db, `counter:${device}`, next)
  return `[#${device}-x${String(next).padStart(3, '0')}]`
}

export function appendEntry(db, mainFile, { at, title, body, device }) {
  let main = readFileSync(mainFile, 'utf8')
  let lines = main.split('\n')
  let loc = locateLog(lines)
  if (!loc) {
    lines.push('', '## 五、当前状态与更新记录', '', LOG, '')
    main = lines.join('\n')
    writeFileSync(mainFile, main, 'utf8')
    lines = main.split('\n')
    loc = locateLog(lines)
  }
  const { head, end } = loc
  if (lines.slice(head + 1, end).some((l) => l.startsWith(`- ${at}：**${title}**`))) {
    return { appended: false, reason: 'duplicate' }
  }
  const id = nextItemId(db, main, device)
  const line = `- ${at}：**${title}**。${body} ${id}`
  let last = head
  for (let i = head + 1; i < end; i += 1) if (lines[i].trim().startsWith('- ')) last = i
  const next = [...lines.slice(0, last + 1), line, ...lines.slice(last + 1)]
  writeFileSync(mainFile, next.join('\n'), 'utf8')
  try { chmodSync(mainFile, 0o600) } catch { /* ignore */ }
  const after = readFileSync(mainFile, 'utf8').split('\n')
  const lost = lines.filter((l) => l.trim() && !after.includes(l))
  return { appended: true, id, line, lostLines: lost.length, verified: after.includes(line) }
}

export function appendRule(db, mainFile, { at, title, body, supersedes = '' }) {
  const main = readFileSync(mainFile, 'utf8')
  const lines = main.split('\n')
  const HEAD = '## 规则'
  let h = lines.findIndex((l) => l.trim() === HEAD)
  if (h < 0) {
    lines.push('', HEAD, '')
    h = lines.length - 2
  }
  const exists = lines.some((l) => l.includes(`**${title}**`) && l.startsWith('- '))
  if (exists) return { appended: false, reason: 'duplicate' }
  if (supersedes) {
    for (let i = h + 1; i < lines.length; i += 1) {
      if (lines[i].includes(`**${supersedes}**`) && lines[i].startsWith('- ')) {
        if (!lines[i].includes('（已被改口）')) lines[i] = `${lines[i]}（已被改口）`
      }
    }
  }
  const line = `- ${at} **${title}**：${body}`
  lines.splice(h + 1, 0, line)
  writeFileSync(mainFile, lines.join('\n'), 'utf8')
  try { chmodSync(mainFile, 0o600) } catch { /* ignore */ }
  const after = readFileSync(mainFile, 'utf8')
  return { appended: after.includes(line), line }
}

export function recentMainLines(cfg, n = 3) {
  if (!existsSync(cfg.mainFile)) return []
  const lines = readFileSync(cfg.mainFile, 'utf8').split('\n')
  const loc = locateLog(lines)
  if (!loc) return []
  return lines.slice(loc.head + 1, loc.end).filter((l) => l.trim().startsWith('- ')).slice(-n)
}
