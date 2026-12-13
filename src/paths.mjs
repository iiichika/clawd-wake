import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

export function dataRoot() {
  if (process.env.HACHIMI_MEMORY_HOME) return process.env.HACHIMI_MEMORY_HOME
  if (process.env.WAKE_MEMORY_HOME) return process.env.WAKE_MEMORY_HOME
  return join(homedir(), '.hachimi-memory')
}

export function deviceOf() {
  return createHash('sha256').update(hostname()).digest('hex').slice(0, 6)
}

const DEFAULTS = {
  name: '哈基米',
  device: '',
  mainFile: 'MEMORY.md',
  anchorsDir: 'anchors',
  personaFile: 'persona.md',
  mirrorDir: '',
  semantic: false,
}

export function resolveConfig(root = dataRoot()) {
  let fileCfg = {}
  const file = join(root, 'config.json')
  if (existsSync(file)) {
    try { fileCfg = JSON.parse(readFileSync(file, 'utf8')) } catch { fileCfg = {} }
  }
  const cfg = { ...DEFAULTS, ...fileCfg }
  const abs = (p, fallback) => {
    const v = String(p || fallback || '')
    if (!v) return ''
    return isAbsolute(v) ? v : resolve(root, v)
  }
  return {
    ...cfg,
    root,
    device: String(cfg.device || deviceOf()),
    mainFile: abs(cfg.mainFile, DEFAULTS.mainFile),
    anchorsDir: abs(cfg.anchorsDir, DEFAULTS.anchorsDir),
    personaFile: abs(cfg.personaFile, DEFAULTS.personaFile),
    mirrorDir: abs(cfg.mirrorDir, ''),
    dbFile: join(root, 'memory.db'),
  }
}

export function ensureRoot(cfg) {
  const dirs = [
    cfg.root,
    cfg.anchorsDir,
    join(cfg.root, 'state'),
    join(cfg.root, 'backups'),
    join(cfg.root, 'skills'),
    join(cfg.root, 'logs'),
  ]
  for (const d of dirs) {
    mkdirSync(d, { recursive: true })
    try { chmodSync(d, 0o700) } catch { /* ignore */ }
  }
}

export function writeDefaultConfig(root = dataRoot()) {
  mkdirSync(root, { recursive: true })
  const file = join(root, 'config.json')
  if (existsSync(file)) return { created: false, file }
  writeFileSync(file, JSON.stringify({ ...DEFAULTS, device: deviceOf() }, null, 2) + '\n', 'utf8')
  try { chmodSync(file, 0o600) } catch { /* ignore */ }
  return { created: true, file }
}
