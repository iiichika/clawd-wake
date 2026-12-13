// macOS 原生毛玻璃桌面悬浮状态条控制器：按需 swiftc 编译、单实例守护、显隐记忆与位置重置
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dataRoot } from './paths.mjs'

const SWIFT_SRC = fileURLToPath(new URL('../macos/WakeFloatingBar.swift', import.meta.url))

function pathsOf(root = dataRoot()) {
  const stateDir = join(root, 'state')
  const binDir = join(root, 'bin')
  return {
    root,
    stateDir,
    binDir,
    binFile: join(binDir, 'wake-floating-bar'),
    pidFile: join(stateDir, 'bar.pid'),
    prefsFile: join(stateDir, 'bar-prefs.json'),
    cmdFile: join(stateDir, 'bar.cmd'),
    resetFile: join(stateDir, 'bar.reset'),
  }
}

function readJson(file, fallback = {}) {
  try {
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  } catch { /* ignore */ }
  return fallback
}

function writeJson(file, obj) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(obj, null, 2) + '\n', 'utf8')
  try { chmodSync(file, 0o600) } catch { /* ignore */ }
}

export function runningBarPid(root = dataRoot()) {
  const { pidFile } = pathsOf(root)
  if (!existsSync(pidFile)) return null
  const pid = Number(String(readFileSync(pidFile, 'utf8')).trim())
  if (!Number.isSafeInteger(pid) || pid <= 1) return null
  try {
    process.kill(pid, 0)
    return pid
  } catch (err) {
    if (err && err.code === 'ESRCH') {
      try { unlinkSync(pidFile) } catch { /* ignore */ }
    }
    return null
  }
}

export function barPrefs(root = dataRoot()) {
  const { prefsFile } = pathsOf(root)
  const prefs = readJson(prefsFile, { enabled: true })
  return { enabled: prefs.enabled !== false }
}

export function ensureBarBinary(root = dataRoot()) {
  if (process.platform !== 'darwin') return { ok: false, reason: '桌面原生悬浮条目前仅支持 macOS' }
  if (!existsSync('/usr/bin/swiftc')) return { ok: false, reason: '未找到 /usr/bin/swiftc（需安装 Xcode Command Line Tools）' }
  if (!existsSync(SWIFT_SRC)) return { ok: false, reason: `未找到源码 ${SWIFT_SRC}` }

  const { binDir, binFile } = pathsOf(root)
  mkdirSync(binDir, { recursive: true })
  try { chmodSync(binDir, 0o700) } catch { /* ignore */ }

  let needsBuild = !existsSync(binFile)
  if (!needsBuild) {
    try {
      needsBuild = statSync(SWIFT_SRC).mtimeMs > statSync(binFile).mtimeMs
    } catch {
      needsBuild = true
    }
  }

  if (needsBuild) {
    execFileSync('/usr/bin/swiftc', ['-O', '-lsqlite3', '-framework', 'Carbon', SWIFT_SRC, '-o', binFile], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    try { chmodSync(binFile, 0o700) } catch { /* ignore */ }
  }
  return { ok: true, binFile, rebuilt: needsBuild }
}

export function barStatus(root = dataRoot()) {
  const pid = runningBarPid(root)
  const prefs = barPrefs(root)
  return {
    supported: process.platform === 'darwin' && existsSync('/usr/bin/swiftc'),
    running: Boolean(pid),
    pid,
    enabled: prefs.enabled,
  }
}

export function startBar(root = dataRoot(), { hostPid = 0, savePref = true } = {}) {
  const { stateDir, prefsFile } = pathsOf(root)
  mkdirSync(stateDir, { recursive: true })
  if (savePref) writeJson(prefsFile, { enabled: true, updatedAt: Date.now() })

  const existing = runningBarPid(root)
  if (existing) return { ok: true, running: true, pid: existing, alreadyRunning: true }

  const built = ensureBarBinary(root)
  if (!built.ok) return built

  const args = ['--root', root]
  if (Number.isSafeInteger(hostPid) && hostPid > 1) {
    args.push('--host-pid', String(hostPid))
  }

  const child = spawn(built.binFile, args, {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, HACHIMI_MEMORY_HOME: root },
  })
  child.unref()
  return { ok: true, running: true, pid: child.pid, rebuilt: built.rebuilt }
}

export function stopBar(root = dataRoot(), { savePref = true } = {}) {
  const { pidFile, prefsFile } = pathsOf(root)
  if (savePref) writeJson(prefsFile, { enabled: false, updatedAt: Date.now() })
  const pid = runningBarPid(root)
  if (pid) {
    try { process.kill(pid, 'SIGTERM') } catch { /* ignore */ }
    try { unlinkSync(pidFile) } catch { /* ignore */ }
  }
  return { ok: true, running: false, stoppedPid: pid }
}

function sendBarCommand(root, command) {
  const { stateDir, cmdFile } = pathsOf(root)
  mkdirSync(stateDir, { recursive: true })
  writeFileSync(cmdFile, `${command}\n`, 'utf8')
  try { chmodSync(cmdFile, 0o600) } catch { /* ignore */ }
}

export function showBar(root = dataRoot(), { hostPid = 0 } = {}) {
  const { stateDir, prefsFile } = pathsOf(root)
  mkdirSync(stateDir, { recursive: true })
  writeJson(prefsFile, { enabled: true, updatedAt: Date.now() })
  const existing = runningBarPid(root)
  if (existing) {
    sendBarCommand(root, 'show')
    return { ok: true, running: true, pid: existing, action: 'show' }
  }
  return startBar(root, { hostPid, savePref: true })
}

export function hideBar(root = dataRoot()) {
  const { stateDir, prefsFile } = pathsOf(root)
  mkdirSync(stateDir, { recursive: true })
  writeJson(prefsFile, { enabled: false, updatedAt: Date.now() })
  const existing = runningBarPid(root)
  if (existing) {
    sendBarCommand(root, 'hide')
    return { ok: true, running: true, pid: existing, visible: false, action: 'hide' }
  }
  return { ok: true, running: false, visible: false, action: 'hide' }
}

export function toggleBar(root = dataRoot(), { hostPid = 0 } = {}) {
  const existing = runningBarPid(root)
  if (existing) {
    sendBarCommand(root, 'toggle')
    return { ok: true, running: true, pid: existing, action: 'toggle' }
  }
  return startBar(root, { hostPid, savePref: true })
}

export function resetBarPosition(root = dataRoot()) {
  const { stateDir, resetFile, winFile } = { ...pathsOf(root), winFile: join(root, 'state', 'bar-window.json') }
  mkdirSync(stateDir, { recursive: true })
  try { if (existsSync(winFile)) unlinkSync(winFile) } catch { /* ignore */ }
  writeFileSync(resetFile, String(Date.now()), 'utf8')
  if (runningBarPid(root)) sendBarCommand(root, 'reset')
  return { ok: true, action: 'reset' }
}

export function autoStartBarIfEnabled(root = dataRoot(), { hostPid = 0 } = {}) {
  if (process.platform !== 'darwin') return { ok: false, skipped: true }
  if (!barPrefs(root).enabled) return { ok: true, running: false, skippedByPref: true }
  if (runningBarPid(root)) return { ok: true, running: true, alreadyRunning: true }
  try {
    return startBar(root, { hostPid, savePref: false })
  } catch {
    return { ok: false }
  }
}
