#!/usr/bin/env node
// Hachimi Wake MCP server：stdio JSON-RPC，提供 mem_* / skill_* 工具与桌面悬浮状态条控制。
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import readline from 'node:readline'
import { openDb } from './db.mjs'
import { dataRoot } from './paths.mjs'
import { appendEvent } from './store.mjs'
import { consolidate } from './consolidate.mjs'
import { recall, openItem, recordUse } from './indexer.mjs'
import { remember } from './remember.mjs'
import { forget, planSink, coolingGate, applySink } from './forget.mjs'
import { addOpen, closeOpen, expireOpen, setDoing, viewNow } from './now.mjs'
import { push, pull, sync, syncStatus } from './sync.mjs'
import { listSkills, saveSkill, promoteSkill, forgetSkill, markSkillUsed, skillTombstones } from './skills.mjs'
import { renderCard } from './card.mjs'
import { rerank } from './vector.mjs'
import { barStatus, hideBar, resetBarPosition, showBar, stopBar, toggleBar } from './floating-bar.mjs'

const VERSION = '1.0.0'

function log(...args) {
  if (process.env.HACHIMI_DEBUG !== '1') return
  try {
    const root = dataRoot()
    mkdirSync(join(root, 'logs'), { recursive: true })
    appendFileSync(join(root, 'logs', 'mcp.log'), `[${new Date().toISOString()}] ${args.join(' ')}\n`)
  } catch { /* ignore */ }
}

let cachedDb = null
function dbOf() {
  if (cachedDb) return cachedDb
  cachedDb = openDb(dataRoot())
  return cachedDb
}

function textResult(payload, isError = false) {
  return {
    content: [{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2) }],
    isError,
  }
}

const TOOLS = [
  {
    name: 'mem_recall',
    description: '按线索翻记忆：返回条目（观察）与锚点（反思）的排序结果。适合回答「之前那个事是什么」「上次怎么定的」。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '线索：关键词、时间（昨天/上周/2026-11-20）、实体' },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
      },
      required: ['query'],
    },
  },
  {
    name: 'mem_open',
    description: '展开一条记忆的原文与来源事件。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
  },
  {
    name: 'mem_remember',
    description: '写入一条锚点（反思层），同时追加到 MEMORY.md 主档。适合结论、承诺、雷点、人格设定。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        body: { type: 'string' },
        topic: { type: 'string', default: '事件' },
        kind: { type: 'string', default: '事' },
        cue: { type: 'string', description: '以后靠什么线索想起它' },
        scene: { type: 'string' },
        tags: { type: 'string' },
        supersedes: { type: 'string', description: '被取代的旧锚点标题' },
        rule: { type: 'boolean', description: 'true 时写进主档「规则」区' },
      },
      required: ['title', 'body'],
    },
  },
  {
    name: 'mem_forget',
    description: '遗忘：按 id 或线索立墓碑，条目从索引移除，同步后其他设备也会删除。高显著条目与高显著锚点默认拒绝，force=true 才强制。',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' } },
        query: { type: 'string' },
        why: { type: 'string', default: 'forgotten' },
        force: { type: 'boolean', description: '强制删除高显著条目（默认拒绝）' },
      },
    },
  },
  {
    name: 'mem_state',
    description: '当场记下正在做什么 / 悬着的事；不传参数则读取。',
    inputSchema: {
      type: 'object',
      properties: {
        doing: { type: 'string', description: '正在做的事；空字符串清除' },
        open: { type: 'array', items: { type: 'string' }, description: '新增悬而未决的事' },
        close: { type: 'string', description: '按 id 或文本关闭' },
        expireDays: { type: 'integer', description: '清理超过 N 天的未闭合项' },
        session: { type: 'string', description: '会话 id；醒来卡按会话分格显示情境' },
      },
    },
  },
  {
    name: 'mem_status',
    description: '体检：事件数、条目数、锚点数、技能、墓碑、同步时间、配置路径。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'mem_sync',
    description: '与同步文件夹交换记忆：pull 先删再并，push 只写自己的目录，both 先拉后推。',
    inputSchema: {
      type: 'object',
      properties: { direction: { type: 'string', enum: ['pull', 'push', 'both'], default: 'both' } },
    },
  },
  {
    name: 'mem_consolidate',
    description: '把事件巩固成条目；rebuild=true 时整库重算。',
    inputSchema: { type: 'object', properties: { rebuild: { type: 'boolean', default: false } } },
  },
  {
    name: 'mem_sink',
    description: '待沉清单：30 天未被确认使用的低显著条目；apply=true 时（过了 24 小时冷静期）执行沉档。',
    inputSchema: { type: 'object', properties: { apply: { type: 'boolean', default: false }, days: { type: 'integer', default: 30 } } },
  },
  {
    name: 'mem_bar',
    description: '控制 macOS 桌面悬浮记忆胶囊状态条：显示、隐藏到菜单栏、切换显隐、重置窗口位置、查询状态或彻底退出。',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'show', 'hide', 'toggle', 'reset', 'quit'],
          default: 'show',
          description: 'show=显示/启动胶囊，hide=隐藏到菜单栏，toggle=切换显隐，reset=重置到右上角，status=查看状态，quit=彻底退出',
        },
      },
    },
  },
  {
    name: 'skill_list',
    description: '列出数据目录里的技能与墓碑状态。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'skill_save',
    description: '保存一个技能到 hachimi-wake 技能库（不自动安装）。',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' }, description: { type: 'string' }, body: { type: 'string' } },
      required: ['name', 'description', 'body'],
    },
  },
  {
    name: 'skill_promote',
    description: '把技能库里的技能复制到 ~/.gemini/config/skills，让 Antigravity 能直接调用。',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'skill_used',
    description: '记录一次技能使用，供显著性排序参考。',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'skill_forget',
    description: '删除技能并立墓碑，防止同步时被别的设备拉回来。',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
]

async function callTool(name, args = {}) {
  const { db, cfg } = dbOf()
  switch (name) {
    case 'mem_recall': {
      consolidate(db)
      const limit = Math.max(1, Math.min(20, Number(args.limit) || 5))
      const wide = cfg.semantic ? Math.max(limit * 3, 12) : limit
      let r = recall(db, args.query, { limit: wide })
      if (cfg.semantic) {
        r.results = await rerank(db, args.query, r.results)
        r.results = r.results.slice(0, limit)
      }
      if (r.results.length) recordUse(db, r.results.map((x) => x.id), 'recall')
      return { ok: true, ...r }
    }
    case 'mem_open': {
      const item = openItem(db, String(args.id || ''))
      return item ? { ok: true, ...item } : { ok: false, reason: '没找到这条记忆' }
    }
    case 'mem_remember': {
      const r = remember(db, cfg, args, { rule: Boolean(args.rule) })
      if (r.ok) recordUse(db, [r.id], 'self-claim')
      return r
    }
    case 'mem_forget':
      if (args.query) consolidate(db)
      return forget(db, cfg, { ids: args.ids || [], query: args.query || '', why: args.why || 'forgotten', force: Boolean(args.force) })
    case 'mem_state': {
      if (args.doing !== undefined) setDoing(db, String(args.doing), { device: cfg.device, session: String(args.session || '') })
      for (const t of args.open || []) addOpen(db, t, { device: cfg.device, session: String(args.session || '') })
      if (args.close) closeOpen(db, String(args.close))
      if (args.expireDays) expireOpen(db, Number(args.expireDays))
      return { ok: true, ...viewNow(db, String(args.session || '')) }
    }
    case 'mem_status': {
      consolidate(db)
      const count = (sql) => db.prepare(sql).get().c
      return {
        ok: true,
        version: VERSION,
        name: cfg.name,
        device: cfg.device,
        dataRoot: cfg.root,
        dbFile: cfg.dbFile,
        mainFile: cfg.mainFile,
        anchorsDir: cfg.anchorsDir,
        mirrorDir: cfg.mirrorDir || null,
        semantic: Boolean(cfg.semantic),
        events: count('SELECT COUNT(*) AS c FROM events'),
        entries: count('SELECT COUNT(*) AS c FROM entries'),
        anchors: count('SELECT COUNT(*) AS c FROM anchors'),
        tombstones: count('SELECT COUNT(*) AS c FROM tombstones'),
        skills: listSkills(cfg),
        skillTombstones: skillTombstones(cfg),
        sync: syncStatus(cfg),
      }
    }
    case 'mem_sync': {
      const direction = String(args.direction || 'both')
      return sync(db, cfg, direction)
    }
    case 'mem_consolidate':
      return { ok: true, ...consolidate(db, { rebuild: Boolean(args.rebuild) }) }
    case 'mem_sink': {
      const candidates = planSink(db, { days: Number(args.days) || 30 })
      const gate = coolingGate(db, candidates)
      if (!args.apply) return { ok: true, candidates: gate.listed.length + gate.ready.length, ready: gate.ready, listed: gate.listed }
      return { ok: true, ...applySink(db, cfg, gate.ready.map((x) => x.id)) }
    }
    case 'mem_bar': {
      const action = String(args.action || 'show')
      const root = cfg.root
      if (action === 'show') return showBar(root)
      if (action === 'hide') return hideBar(root)
      if (action === 'toggle') return toggleBar(root)
      if (action === 'reset') return resetBarPosition(root)
      if (action === 'quit') return stopBar(root)
      return { ok: true, ...barStatus(root) }
    }
    case 'skill_list':
      return { ok: true, skills: listSkills(cfg) }
    case 'skill_save':
      return saveSkill(cfg, args)
    case 'skill_promote':
      return promoteSkill(cfg, args.name)
    case 'skill_used':
      return markSkillUsed(db, args.name)
    case 'skill_forget':
      return forgetSkill(cfg, args.name)
    default:
      throw new Error(`未知工具：${name}`)
  }
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}

async function handle(msg) {
  const { id, method, params } = msg || {}
  if (method === undefined) return
  if (method === 'initialize') {
    return send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || '2025-06-18',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'hachimi-wake', version: VERSION },
        instructions: 'Hachimi Wake：先 mem_recall 再回答；长期结论用 mem_remember 落成锚点；当下状态用 mem_state；桌面悬浮胶囊用 mem_bar。',
      },
    })
  }
  if (method === 'notifications/initialized') return
  if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} })
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } })
  if (method === 'resources/list') return send({ jsonrpc: '2.0', id, result: { resources: [] } })
  if (method === 'prompts/list') return send({ jsonrpc: '2.0', id, result: { prompts: [] } })
  if (method === 'tools/call') {
    const name = params?.name
    try {
      const result = await callTool(name, params?.arguments || {})
      return send({ jsonrpc: '2.0', id, result: textResult(result, result && result.ok === false) })
    } catch (err) {
      log('tool error', name, String(err && err.stack || err))
      return send({ jsonrpc: '2.0', id, result: textResult({ ok: false, reason: String(err && err.message || err) }, true) })
    }
  }
  if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } })
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  if (!line.trim()) return
  let msg
  try { msg = JSON.parse(line) } catch { log('bad json', line.slice(0, 120)); return }
  handle(msg).catch((err) => log('handle error', String(err && err.stack || err)))
})
rl.on('close', () => process.exit(0))
process.on('uncaughtException', (err) => log('uncaught', String(err && err.stack || err)))
process.on('unhandledRejection', (err) => log('unhandled', String(err && err.stack || err)))
