import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// Tests reuse the React copy that ships with the installed DSH profile so the
// repository needs no node_modules install of its own. The runner sets
// DSH_PROFILE_DIR; fall back to the default DSH profile location elsewhere.
const profileCandidates = [
  process.env.DSH_PROFILE_DIR && resolve(process.env.DSH_PROFILE_DIR, 'package.json'),
  resolve(homedir(), '.dsh', 'profiles', 'tauri', 'package.json'),
].filter(Boolean)
const profilePackage = profileCandidates.find((candidate) => existsSync(candidate))
if (!profilePackage) {
  throw new Error('Run these checks on a machine with a DSH profile (set DSH_PROFILE_DIR if it is not in the default location).')
}
const profileRequire = createRequire(profilePackage)
const React = profileRequire('react')
let loaded
globalThis.window = globalThis
globalThis.__DSH_APPLE_SIDEBAR_TEST__ = true
globalThis.__ModuleLoader__ = {
  load(definition) {
    loaded = definition
  },
}
vm.runInThisContext(readFileSync(resolve(root, 'lib/client.js'), 'utf8'), {
  filename: 'lib/client.js',
})
assert.equal(loaded.id, 'dsh-apple-sidebar')
const plugin = loaded.factory((id) => (id === 'react' ? React : profileRequire(id)))
const api = plugin.internals
assert.ok(api, 'test seam exports internals')

let checks = 0
function check(name, fn) {
  fn()
  checks += 1
  console.log(`  ok  ${name}`)
}

check('cost uses per-period DeepSeek buckets from contextActivity', () => {
  const activity = {
    days: {
      '2026-12-19': {
        requests: 3,
        cost: {
          'deepseek-account': {
            'deepseek-flash': {
              off: { uncached: 1_000_000, cacheRead: 10_000_000, cacheWrite: 0, output: 100_000 },
            },
          },
        },
      },
      '2026-12-20': {
        requests: 2,
        cost: {
          'deepseek-account': {
            'deepseek-flash': {
              peak: { uncached: 500_000, cacheRead: 1_000_000, cacheWrite: 0, output: 50_000 },
            },
          },
        },
      },
    },
  }
  const result = api.deriveSpend(activity, null, Date.UTC(2026, 11, 20, 3))
  assert.equal(result.source, 'activity')
  assert.equal(result.requests, 5)
  assert.equal(result.hasUnpriced, false)
  assert.ok(Math.abs(result.amount - 3.04) < 1e-9, `amount was ${result.amount}`)
})

check('cost handles pro models, unknown models and cache-write buckets', () => {
  const activity = {
    days: {
      only: {
        requests: 1,
        cost: {
          'deepseek-account': {
            'deepseek-pro': {
              off: { uncached: 1_000_000, cacheRead: 1_000_000, cacheWrite: 0, output: 1_000_000 },
            },
            'some-future-model': {
              off: { uncached: 100, cacheRead: 0, cacheWrite: 0, output: 0 },
            },
          },
        },
      },
    },
  }
  const result = api.deriveSpend(activity, null, 0)
  assert.equal(result.hasUnpriced, true)
  assert.ok(Math.abs(result.amount - 10.04) < 1e-9, `amount was ${result.amount}`)
})

check('cost falls back to tokenUsage when no activity projection exists', () => {
  const usage = {
    uncachedInputTokens: 1_000_000,
    cacheReadTokens: 1_000_000,
    cacheWriteTokens: 0,
    outputTokens: 1_000_000,
  }
  const mondayPeak = new Date('2026-12-21T10:00:00+08:00').getTime()
  const mondayOffPeak = new Date('2026-12-21T13:00:00+08:00').getTime()
  const sunday = new Date('2026-12-20T10:00:00+08:00').getTime()
  const peak = api.deriveSpend({ days: {} }, usage, mondayPeak)
  assert.equal(peak.source, 'fallback')
  assert.equal(peak.requests, null)
  assert.ok(Math.abs(peak.amount - 10.04) < 1e-9, `peak was ${peak.amount}`)
  const off = api.deriveSpend(null, usage, mondayOffPeak)
  assert.ok(Math.abs(off.amount - 5.02) < 1e-9, `off was ${off.amount}`)
  const weekend = api.deriveSpend(null, usage, sunday)
  assert.ok(Math.abs(weekend.amount - 5.02) < 1e-9, `weekend was ${weekend.amount}`)
})

check('wallet formatting preserves currency, sign and precision', () => {
  assert.equal(api.formatWallet({ currency: 'CNY', balance: '53.7' }), '¥53.70')
  assert.equal(api.formatWallet({ currency: 'CNY', balance: -1.2 }), '−¥1.20')
  assert.equal(api.formatWallet({ currency: 'USD', balance: 0 }), '$0.00')
  assert.equal(api.formatWallet({ currency: 'JPY', balance: 120 }), 'JPY 120')
})

check('balance classifier separates paid and bonus wallets and keeps failure states', () => {
  const ready = api.classifyBalance({
    status: 'ready',
    value: [{ currency: 'CNY', balance: '12.34' }],
    bonusWallets: [{ currency: 'CNY', balance: '2.00' }],
  })
  assert.equal(ready.kind, 'ready')
  assert.equal(ready.balance.wallets.length, 1)
  assert.equal(ready.balance.bonusWallets.length, 1)
  assert.deepEqual(api.classifyBalance({ status: 'failed' }), { kind: 'failed' })
  assert.deepEqual(api.classifyBalance(null), { kind: 'none' })
})

check('activity follows prompt, pending tool, live phase and turn completion', () => {
  const event = (time, type, data = {}) => ({ type: 'event', event: { type, time, data } })
  const entries = [
    event(1_000, 'user/message', {
      source: { kind: 'user' },
      content: [{ type: 'text', text: '帮我设计一个苹果风侧边栏' }],
    }),
    event(1_010, 'turn/start', { turn: 1 }),
    event(1_020, 'tool/call', { turn: 1, step: 1, callId: 'a', name: 'read', arguments: '{"file_path":"a.ts"}' }),
    event(1_030, 'tool/result', { turn: 1, step: 1, message: { toolCallId: 'a' } }),
    { type: 'transient', event: { type: 'assistant/live-chunk', time: 1_040, data: { chunk: { type: 'reasoning-delta' } } } },
  ]
  let activity = api.deriveActivity({ entries }, true)
  assert.equal(activity.prompt, '帮我设计一个苹果风侧边栏')
  assert.equal(activity.startedAt, 1_010)
  assert.equal(activity.phase, '正在推理思考')
  assert.equal(activity.pendingCount, 0)

  entries.push(
    event(1_050, 'tool/call', {
      turn: 1,
      step: 1,
      callId: 'b',
      name: 'pwsh',
      arguments: '{"description":"Build the plugin","command":"node scripts/build.mjs"}',
    }),
    event(1_051, 'tool/call', {
      turn: 1,
      step: 1,
      callId: 'c',
      name: 'apply_patch',
      arguments: '*** Begin Patch\n*** Update File: src/client.js',
    }),
  )
  activity = api.deriveActivity({ entries }, true)
  assert.equal(activity.pendingCount, 2)
  assert.equal(activity.phase, '正在编辑文件')
  assert.equal(activity.detail, 'src/client.js')

  entries.push(event(1_060, 'turn/end', { turn: 1 }))
  activity = api.deriveActivity({ entries }, false)
  assert.equal(activity.hasPrompt, true)
  assert.equal(activity.startedAt, null)
  assert.equal(activity.phase, '')
  assert.equal(activity.pendingCount, 0)
})

check('synthetic user messages do not replace the displayed human prompt', () => {
  const entries = [
    { type: 'event', event: { type: 'user/message', time: 1, data: { source: { kind: 'user' }, content: '真正的提问' } } },
    { type: 'event', event: { type: 'user/message', time: 2, data: { source: { kind: 'system' }, content: '内部提示' } } },
  ]
  const activity = api.deriveActivity({ entries }, false)
  assert.equal(activity.prompt, '真正的提问')
})

check('duration is formatted as mm:ss and h:mm:ss', () => {
  assert.equal(api.formatDuration(65_000), '01:05')
  assert.equal(api.formatDuration(3_665_000), '1:01:05')
  assert.equal(api.formatDuration(500), '00:00')
})

function makeObservable(initial) {
  let value = initial
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set(next) {
      value = next
      for (const listener of [...listeners]) listener(value)
    },
  }
}

async function checkAsync(name, fn) {
  await fn()
  checks += 1
  console.log(`  ok  ${name}`)
}

await checkAsync('task watcher reveals the native session panel at the start of every run', () => {
  const mounted = makeObservable(null)
  const list = makeObservable({ byId: {} })
  let opens = 0
  const ctx = {
    sidebarRight: {
      mounted,
    },
    sessions: { list },
  }
  const dispose = api.watchTaskRuns(ctx, {
    retryDelayMs: 5,
    maxRetries: 2,
    reveal() {
      opens += 1
      return true
    },
  })

  mounted.set('s1')
  list.set({ byId: { s1: { running: false } } })
  assert.equal(opens, 0, 'an idle session must not open the sidebar')

  list.set({ byId: { s1: { running: true } } })
  assert.equal(opens, 1, 'idle → running opens the sidebar')
  list.set({ byId: { s1: { running: true }, other: { running: true } } })
  assert.equal(opens, 1, 'updates during the same run do not re-open it')

  list.set({ byId: { s1: { running: false } } })
  list.set({ byId: { s1: { running: true } } })
  assert.equal(opens, 2, 'the next run opens the sidebar again')

  mounted.set('s2')
  list.set({ byId: { s1: { running: true }, s2: { running: true } } })
  assert.equal(opens, 3, 'switching to an already-running session reveals it')

  mounted.set('s3')
  list.set({ byId: { s3: { running: false } } })
  assert.equal(opens, 3, 'switching to an idle session does not reveal it')
  list.set({ byId: { s3: { running: true } } })
  assert.equal(opens, 4)

  dispose()
  list.set({ byId: { s3: { running: false } } })
  list.set({ byId: { s3: { running: true } } })
  assert.equal(opens, 4, 'disposing stops observing task starts')
})

await checkAsync('task watcher retries until the native panel toggle is ready', async () => {
  const mounted = makeObservable('s1')
  const list = makeObservable({ byId: { s1: { running: true } } })
  let attempts = 0
  let opens = 0
  const ctx = {
    sidebarRight: {
      mounted,
    },
    sessions: { list },
  }
  const dispose = api.watchTaskRuns(ctx, {
    retryDelayMs: 5,
    maxRetries: 3,
    reveal() {
      attempts += 1
      if (attempts === 1) return false
      opens += 1
      return true
    },
  })
  assert.equal(attempts, 1)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(opens, 1)
  assert.ok(attempts >= 2)
  const settledAttempts = attempts
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(attempts, settledAttempts, 'a successful open stops the retry loop')
  dispose()
})

function makeToggle({ expanded = false, disabled = false, visible = true } = {}) {
  const toggle = {
    clicks: 0,
    getAttribute(name) {
      if (name === 'aria-expanded') return String(toggle.expanded)
      if (name === 'aria-disabled') return disabled ? 'true' : undefined
      return null
    },
    getBoundingClientRect() {
      return visible ? { width: 28, height: 28 } : { width: 0, height: 0 }
    },
    click() {
      toggle.clicks += 1
      toggle.expanded = true
    },
  }
  toggle.expanded = expanded
  return toggle
}

check('native panel reveal uses the visible enabled session-panel toggle', () => {
  const hidden = makeToggle({ visible: false })
  const disabled = makeToggle({ disabled: true })
  const collapsed = makeToggle()
  const root = { querySelectorAll: () => [hidden, disabled, collapsed] }
  assert.equal(api.revealNativeSessionPanel(root), true)
  assert.equal(collapsed.clicks, 1)
  assert.equal(hidden.clicks, 0)
  assert.equal(disabled.clicks, 0)
})

check('native panel reveal is idempotent and skips unavailable views', () => {
  const visible = makeToggle({ expanded: true })
  const root = { querySelectorAll: () => [visible] }
  assert.equal(api.revealNativeSessionPanel(root), true)
  assert.equal(visible.clicks, 0, 'an already-open panel is left untouched')
  const unavailable = { querySelectorAll: () => [makeToggle({ disabled: true })] }
  assert.equal(api.revealNativeSessionPanel(unavailable), false)
  assert.equal(api.revealNativeSessionPanel({ querySelectorAll: () => [] }), false)
  assert.equal(api.revealNativeSessionPanel(null), false)
})

check('legacy dock tabs are closed once so old sessions can boot safely', () => {
  const closed = []
  let expanded = true
  let toggles = 0
  const ctx = {
    sidebarRight: {
      active: () => ({ id: 'tab-3', kind: 'apple-sidebar' }),
      close: (id) => closed.push(id),
      isExpanded: () => expanded,
      toggleExpanded: () => {
        toggles += 1
        expanded = !expanded
      },
    },
  }
  assert.equal(api.retireLegacySidebarTab(ctx), true)
  assert.deepEqual(closed, ['tab-3'])
  assert.equal(toggles, 1)
  assert.equal(expanded, false)

  const unrelated = {
    sidebarRight: {
      active: () => ({ id: 'other', kind: 'context' }),
      close: () => assert.fail('must not close an unrelated tab'),
      toggleExpanded: () => assert.fail('must not collapse an unrelated tab'),
    },
  }
  assert.equal(api.retireLegacySidebarTab(unrelated), false)
})

await checkAsync('legacy dock cleanup retries after the right sidebar mounts', async () => {
  const mounted = makeObservable(null)
  const closed = []
  let legacyPending = true
  const ctx = {
    sidebarRight: {
      mounted,
      active: () =>
        mounted.getSnapshot() && legacyPending ? { id: 'legacy-1', kind: 'apple-sidebar' } : null,
      close: (id) => {
        closed.push(id)
        legacyPending = false
      },
      isExpanded: () => false,
      toggleExpanded: () => {},
    },
  }
  const dispose = api.retireLegacySidebarTabs(ctx)
  assert.deepEqual(closed, [])
  mounted.set('session-1')
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.deepEqual(closed, ['legacy-1'])
  const count = closed.length
  mounted.set('session-2')
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(closed.length, count, 'cleaned tab is not closed again')
  dispose()
})

console.log(`\n${checks} checks passed for dsh-apple-sidebar.`)
