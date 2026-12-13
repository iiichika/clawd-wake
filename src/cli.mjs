#!/usr/bin/env node
// 命令行入口：status / wake / recall / remember / sync / consolidate
import { openDb } from './db.mjs'
import { dataRoot } from './paths.mjs'
import { consolidate } from './consolidate.mjs'
import { recall, openItem } from './indexer.mjs'
import { remember } from './remember.mjs'
import { forget } from './forget.mjs'
import { renderCard } from './card.mjs'
import { sync } from './sync.mjs'
import { barStatus, hideBar, resetBarPosition, showBar, startBar, stopBar, toggleBar } from './floating-bar.mjs'
import { queryWakeStatus } from './status-query.mjs'

function argOf(name, fallback = '') {
  const i = process.argv.indexOf(name)
  return i >= 0 ? String(process.argv[i + 1] ?? fallback) : fallback
}
const has = (name) => process.argv.includes(name)

function positional(start = 3) {
  const out = []
  for (let i = start; i < process.argv.length; i += 1) {
    const a = process.argv[i]
    if (a === '--limit' || a === '--id') { i += 1; continue }
    if (a.startsWith('--')) continue
    out.push(a)
  }
  return out.join(' ')
}

function out(value) {
  process.stdout.write(typeof value === 'string' ? value + '\n' : JSON.stringify(value, null, 2) + '\n')
}

const cmd = process.argv[2] || 'status'
const { db, cfg } = openDb(dataRoot())

try {
  switch (cmd) {
    case 'status': {
      consolidate(db)
      const c = (sql) => db.prepare(sql).get().c
      out({
        name: cfg.name,
        device: cfg.device,
        root: cfg.root,
        mainFile: cfg.mainFile,
        mirrorDir: cfg.mirrorDir || null,
        events: c('SELECT COUNT(*) AS c FROM events'),
        entries: c('SELECT COUNT(*) AS c FROM entries'),
        anchors: c('SELECT COUNT(*) AS c FROM anchors'),
        tombstones: c('SELECT COUNT(*) AS c FROM tombstones'),
      })
      break
    }
    case 'wake':
      consolidate(db)
      out(renderCard(db, cfg, { session: argOf('--session') }))
      break
    case 'recall': {
      consolidate(db)
      out(recall(db, positional(), { limit: Number(argOf('--limit', '5')) }))
      break
    }
    case 'open':
      out(openItem(db, process.argv[3]))
      break
    case 'remember': {
      const r = remember(db, cfg, {
        title: argOf('--title'),
        body: argOf('--body'),
        topic: argOf('--topic', '事件'),
        kind: argOf('--kind', '事'),
        cue: argOf('--cue'),
        tags: argOf('--tags'),
        rule: has('--rule'),
      }, { rule: has('--rule') })
      out(r)
      break
    }
    case 'forget':
      consolidate(db)
      out(forget(db, cfg, { query: positional(), ids: has('--id') ? [argOf('--id')] : [], force: has('--force') }))
      break
    case 'sync':
      out(sync(db, cfg, argOf('--direction', process.argv[3] || 'both')))
      break
    case 'consolidate':
      out(consolidate(db, { rebuild: has('--rebuild') }))
      break
    case 'bar': {
      const sub = process.argv[3] || 'status'
      const root = dataRoot()
      if (sub === 'start') out(startBar(root))
      else if (sub === 'show') out(showBar(root))
      else if (sub === 'hide') out(hideBar(root))
      else if (sub === 'stop' || sub === 'quit') out(stopBar(root))
      else if (sub === 'toggle') out(toggleBar(root))
      else if (sub === 'reset') out(resetBarPosition(root))
      else out({ ...barStatus(root), snapshot: queryWakeStatus(root) })
      break
    }
    default:
      out({ usage: 'hachimi-wake [status|wake|recall <q>|open <id>|remember --title --body|forget <q>|sync [push|pull|both]|consolidate [--rebuild]|bar [status|start|show|hide|toggle|reset|quit]]' })
  }
} catch (err) {
  process.stderr.write(String(err && err.stack || err) + '\n')
  process.exit(1)
}
