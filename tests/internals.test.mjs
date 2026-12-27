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

check('dual-ring shares use the paid wallet and add up to 100%', () => {
  const model = api.walletShareModel(18.09, {
    known: true,
    signedIn: true,
    balance: {
      wallets: [{ currency: 'CNY', balance: '72.51' }],
      bonusWallets: [{ currency: 'CNY', balance: '10.00' }],
    },
  })
  assert.equal(model.hasBalance, true)
  assert.equal(model.balance, 72.51)
  assert.ok(Math.abs(model.spendRatio - 0.1996) < 0.001)
  assert.ok(Math.abs(model.balanceRatio - 0.8004) < 0.001)
  assert.equal(model.spendPct, 20)
  assert.equal(model.balancePct, 80)
  assert.equal(model.spendCaption, '占合计 20%')
  assert.equal(model.balanceCaption, '占合计 80%')
  assert.equal(model.walletParts.full, '¥72.51')
  assert.equal(model.walletParts.amount, '72.51')
})

check('dual-ring shares keep unknown balances, empty wallets and zero totals sane', () => {
  const loading = api.walletShareModel(18.09, { known: false, signedIn: false, balance: null })
  assert.equal(loading.hasBalance, false)
  assert.equal(loading.spendRatio, 0)
  assert.equal(loading.spendCaption, '正在读取账户')
  const zero = api.walletShareModel(0, {
    known: true,
    signedIn: true,
    balance: { wallets: [{ currency: 'CNY', balance: '0' }], bonusWallets: [] },
  })
  assert.equal(zero.hasBalance, true)
  assert.equal(zero.spendRatio, 0)
  assert.equal(zero.balanceRatio, 0)
  assert.equal(zero.spendPct, 0)
  assert.equal(zero.balancePct, 0)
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

check('composer dock summary mirrors live spend and paid balance', () => {
  const ready = api.walletDockSummary(
    { amount: 18.09 },
    {
      known: true,
      signedIn: true,
      balance: { wallets: [{ currency: 'CNY', balance: '72.51' }], bonusWallets: [] },
    },
  )
  assert.equal(ready.spendText, '¥18.09')
  assert.equal(ready.balanceText, '¥72.51')
  assert.match(ready.ariaLabel, /本会话花费 ¥18\.09/)
  assert.match(ready.ariaLabel, /账户余额 ¥72\.51/)
  assert.equal(ready.model.spendPct, 20)
  assert.equal(ready.model.balancePct, 80)

  const loading = api.walletDockSummary(
    { amount: 0 },
    { known: false, signedIn: false, balance: null },
  )
  assert.equal(loading.spendText, '¥0.00')
  assert.equal(loading.balanceText, '—')
  assert.match(loading.ariaLabel, /尚未同步/)
})

check('wallet auto-opens only at the start of a run for each session', () => {
  assert.equal(api.shouldOpenWallet(null, 's1', true), true)
  assert.equal(api.shouldOpenWallet(null, 's1', false), false)
  assert.equal(api.shouldOpenWallet({ sessionId: 's1', running: true }, 's1', true), false)
  assert.equal(api.shouldOpenWallet({ sessionId: 's1', running: true }, 's1', false), false)
  assert.equal(api.shouldOpenWallet({ sessionId: 's1', running: false }, 's1', true), true)
  assert.equal(api.shouldOpenWallet({ sessionId: 's1', running: true }, 's2', true), true)
  assert.equal(api.shouldOpenWallet({ sessionId: 's1', running: true }, 's2', false), false)
})

check('wallet popover anchor stays inside the viewport and above the dock', () => {
  const anchor = api.walletPopoverAnchor(
    { top: 930, right: 1100, bottom: 950, left: 1000 },
    1596,
    961,
  )
  assert.deepEqual(anchor, { left: 740, bottom: 41, width: 360, maxHeight: 908 })
  const narrow = api.walletPopoverAnchor(
    { top: 700, right: 319, bottom: 720, left: 250 },
    320,
    768,
  )
  assert.equal(narrow.width, 296)
  assert.equal(narrow.left, 12)
  assert.ok(narrow.left + narrow.width <= 320 - 12)
  assert.ok(narrow.bottom + narrow.maxHeight <= 768 - 12)
})

console.log(`\n${checks} checks passed for dsh-apple-sidebar.`)
