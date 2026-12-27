/*
 * dsh-apple-sidebar — browser half.
 *
 * This file is wrapped by scripts/build.mjs and loaded by DSH's client module
 * loader. It intentionally depends only on React; every other capability is
 * supplied through the first-party Cordis services injected below.
 */

const React = require('react')
let ReactDOM = null
try {
  ReactDOM = require('react-dom')
} catch {
  /* Unit tests only provide React; the real DSH runtime provides react-dom. */
}

const h = React.createElement
const { useCallback, useEffect, useMemo, useRef, useState } = React

const NAME = 'dsh-apple-sidebar'
const TAB_KIND = 'apple-sidebar'
const SECTION_ID = 'dsh-apple-sidebar'
const SESSION_PANEL_TOGGLE_SELECTOR = '[data-session-panel-toggle]'
const STYLE_ID = 'dsh-apple-sidebar/styles'
const TOP_UP_FALLBACK = 'https://platform.deepseek.com/top_up'
const THEME_LABELS = { light: 'light', dark: 'dark' }

/*
 * DeepSeek's public list prices in CNY per million tokens, captured from the
 * official pricing page on 2026-12-20. Peak hours are 09:00–12:00 and
 * 14:00–18:00 Beijing time on working days; all other hours are off-peak.
 * "uncached" is a cache miss and "cacheRead" is a cache hit. DeepSeek's
 * automatic context cache has no separate write charge.
 */
const RATES = {
  flash: {
    off: { uncached: 1, cacheRead: 0.02, cacheWrite: 0, output: 4 },
    peak: { uncached: 2, cacheRead: 0.04, cacheWrite: 0, output: 8 },
  },
  pro: {
    off: { uncached: 2, cacheRead: 0.04, cacheWrite: 0, output: 8 },
    peak: { uncached: 4, cacheRead: 0.08, cacheWrite: 0, output: 16 },
  },
}

const RATE_NOTE =
  '按 DeepSeek 官方公开价估算：deepseek-flash 非高峰每百万 Token 输入（缓存未命中）¥1、输入（缓存命中）¥0.02、输出 ¥4；高峰时段为两倍。实际扣费以 DeepSeek 账单为准。'

const ZERO_USAGE = {
  uncachedInputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
}

let stylesheet = __APPLE_SIDEBAR_STYLES__

/* -------------------------------------------------------------------------- */
/* Small, dependency-free formatting helpers                                  */
/* -------------------------------------------------------------------------- */

function numeric(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

function formatInteger(value) {
  return Math.max(0, Math.round(numeric(value))).toLocaleString('en-US')
}

function formatCostNumber(value) {
  const number = Math.max(0, numeric(value))
  if (number === 0) return '0.00'
  if (number < 0.01) return number.toFixed(4)
  if (number < 1) return number.toFixed(3)
  return number.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function formatCny(value) {
  return `¥${formatCostNumber(value)}`
}

function currencySymbol(currency) {
  if (currency === 'CNY') return '¥'
  if (currency === 'USD') return '$'
  return currency ? `${currency} ` : ''
}

function formatWallet(wallet) {
  if (!wallet || typeof wallet !== 'object') return ''
  const number = Number(wallet.balance)
  const symbol = currencySymbol(wallet.currency)
  if (!Number.isFinite(number)) return `${symbol}${String(wallet.balance ?? '—')}`
  const negative = number < 0
  const amount = Math.abs(number)
  const showCents = wallet.currency === 'CNY' || wallet.currency === 'USD'
  const text = amount.toLocaleString('en-US', {
    minimumFractionDigits: showCents ? 2 : 0,
    maximumFractionDigits: showCents ? 2 : 4,
  })
  return `${negative ? '−' : ''}${symbol}${text}`
}

function primaryWalletOf(balance) {
  const wallets = balance && Array.isArray(balance.wallets) ? makeWallets(balance.wallets) : []
  if (wallets.length === 0) return null
  return wallets.find((wallet) => wallet.currency === 'CNY') || wallets[0]
}

function splitWalletMoney(wallet) {
  const full = formatWallet(wallet)
  if (!full) return { prefix: '', symbol: '', amount: '—', full: '' }
  const symbol = currencySymbol(wallet.currency)
  const index = symbol ? full.indexOf(symbol) : -1
  if (index < 0) return { prefix: '', symbol: '', amount: full, full }
  return {
    prefix: full.slice(0, index),
    symbol,
    amount: full.slice(index + symbol.length),
    full,
  }
}

function walletShareModel(spendAmount, account) {
  const spend = Math.max(0, numeric(spendAmount))
  const ready = Boolean(
    account && account.known !== false && account.signedIn && account.balance,
  )
  const wallet = ready ? primaryWalletOf(account.balance) : null
  const numericWallet = wallet || (ready ? { currency: 'CNY', balance: 0 } : null)
  const rawBalance = numericWallet ? Number(numericWallet.balance) : NaN
  const hasBalance = Boolean(numericWallet) && Number.isFinite(rawBalance)
  const balance = hasBalance ? Math.max(0, rawBalance) : 0
  const total = hasBalance ? spend + balance : 0
  const spendRatio = hasBalance && total > 0 ? Math.min(1, spend / total) : 0
  const balanceRatio = hasBalance && total > 0 ? Math.min(1, balance / total) : 0
  const spendPct = hasBalance && total > 0 ? Math.round(spendRatio * 100) : 0
  const balancePct = hasBalance && total > 0 ? 100 - spendPct : 0

  let caption = '等待余额同步'
  if (account && account.known === false) caption = '正在读取账户'
  else if (account && account.known !== false && !account.signedIn) caption = '登录后同步余额'
  else if (account && account.error && !hasBalance) caption = '余额暂时不可用'
  else if (ready && !hasBalance) caption = '余额数据异常'

  return {
    spend,
    balance,
    hasBalance,
    total,
    spendRatio,
    balanceRatio,
    spendPct,
    balancePct,
    spendCaption: hasBalance ? `占合计 ${spendPct}%` : caption,
    balanceCaption: hasBalance ? `占合计 ${balancePct}%` : caption,
    wallet: numericWallet,
    walletParts: numericWallet ? splitWalletMoney(numericWallet) : { prefix: '', symbol: '', amount: '—', full: '' },
  }
}

function formatClock(timestamp) {
  if (!timestamp) return ''
  try {
    return new Date(timestamp).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  } catch {
    return ''
  }
}

function formatDuration(milliseconds) {
  const total = Math.max(0, Math.floor(numeric(milliseconds) / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}

function truncate(value, length) {
  const text = String(value ?? '')
  return text.length > length ? `${text.slice(0, Math.max(1, length - 1))}…` : text
}

function cleanSnippet(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function textOfContent(content) {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim()
}

/* -------------------------------------------------------------------------- */
/* Cost estimation                                                             */
/* -------------------------------------------------------------------------- */

function ratesForModel(model) {
  const name = String(model ?? '').toLowerCase()
  if (name.includes('flash') || name === 'deepseek-chat' || name === 'deepseek-reasoner') return RATES.flash
  if (name.includes('pro')) return RATES.pro
  return null
}

function isPeakNow(now) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Shanghai',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(now))
    const part = (type) => parts.find((item) => item.type === type)?.value
    const weekday = part('weekday')
    if (weekday === 'Sat' || weekday === 'Sun') return false
    const minutes = numeric(part('hour')) * 60 + numeric(part('minute'))
    return (minutes >= 9 * 60 && minutes < 12 * 60) || (minutes >= 14 * 60 && minutes < 18 * 60)
  } catch {
    return false
  }
}

function bucketTotal(buckets) {
  if (!buckets || typeof buckets !== 'object') return 0
  return (
    numeric(buckets.uncached) +
    numeric(buckets.cacheRead) +
    numeric(buckets.cacheWrite) +
    numeric(buckets.output)
  )
}

function costFromBuckets(buckets, rate) {
  return (
    (numeric(buckets.uncached) * rate.uncached +
      numeric(buckets.cacheRead) * rate.cacheRead +
      numeric(buckets.cacheWrite) * rate.cacheWrite +
      numeric(buckets.output) * rate.output) /
    1_000_000
  )
}

/**
 * DeepSeek's contextActivity projection already tags buckets by day, provider,
 * model and pricing period. Summing those buckets keeps our estimate aligned
 * with the provider-side accounting instead of guessing prices from a mix of
 * providers. If the projection is unavailable we fall back to provider-
 * reported totals from tokenUsage, clearly marked as an estimate in the UI.
 */
function deriveSpend(contextActivity, tokenUsage, now) {
  let amount = 0
  let requests = 0
  let sawActivity = false
  let hasUnpriced = false
  let sawRequests = false
  const days = contextActivity && typeof contextActivity === 'object' ? contextActivity.days : null

  if (days && typeof days === 'object') {
    for (const day of Object.values(days)) {
      if (!day || typeof day !== 'object') continue
      if (Number.isFinite(Number(day.requests))) {
        requests += Number(day.requests)
        sawRequests = true
      }
      if (!day.cost || typeof day.cost !== 'object') continue
      for (const models of Object.values(day.cost)) {
        if (!models || typeof models !== 'object') continue
        for (const [model, periods] of Object.entries(models)) {
          if (!periods || typeof periods !== 'object') continue
          const rates = ratesForModel(model)
          for (const [period, buckets] of Object.entries(periods)) {
            if (bucketTotal(buckets) <= 0) continue
            sawActivity = true
            if (!rates) {
              hasUnpriced = true
              continue
            }
            const rate = period === 'peak' ? rates.peak : rates.off
            amount += costFromBuckets(buckets, rate)
          }
        }
      }
    }
  }

  if (sawActivity) {
    return {
      amount,
      requests: sawRequests ? requests : null,
      source: 'activity',
      hasUnpriced,
    }
  }

  const usage = tokenUsage && typeof tokenUsage === 'object' ? tokenUsage : ZERO_USAGE
  const rates = isPeakNow(now) ? RATES.flash.peak : RATES.flash.off
  const estimated = costFromBuckets(
    {
      uncached: usage.uncachedInputTokens,
      cacheRead: usage.cacheReadTokens,
      cacheWrite: usage.cacheWriteTokens,
      output: usage.outputTokens,
    },
    rates,
  )
  return { amount: estimated, requests: null, source: 'fallback', hasUnpriced: false }
}

function totalTokensOf(usage) {
  if (!usage || typeof usage !== 'object') return 0
  return (
    numeric(usage.uncachedInputTokens) +
    numeric(usage.cacheReadTokens) +
    numeric(usage.cacheWriteTokens) +
    numeric(usage.outputTokens)
  )
}

/* -------------------------------------------------------------------------- */
/* Account snapshot reading                                                    */
/* -------------------------------------------------------------------------- */

function makeWallets(list) {
  return Array.isArray(list) ? list.filter((wallet) => wallet && typeof wallet === 'object') : []
}

function classifyBalance(details) {
  if (!details || typeof details !== 'object') return { kind: 'none' }
  if (details.status === 'failed') return { kind: 'failed' }
  if (Array.isArray(details)) {
    return { kind: 'ready', balance: { wallets: makeWallets(details), bonusWallets: [] } }
  }
  if (details.status === 'ready' || 'value' in details || 'wallets' in details) {
    return {
      kind: 'ready',
      balance: {
        wallets: makeWallets(details.value ?? details.wallets),
        bonusWallets: makeWallets(details.bonusWallets),
      },
    }
  }
  return { kind: 'none' }
}

function initialAccountState(ctx) {
  const empty = {
    view: null,
    known: false,
    signedIn: false,
    links: {},
    balance: null,
    error: null,
    updatedAt: null,
  }
  try {
    const snapshot = ctx.accountUi.getSnapshot()
    return mergeAccountSnapshot(empty, snapshot)
  } catch {
    return empty
  }
}

function mergeAccountSnapshot(previous, snapshot) {
  const view = snapshot && typeof snapshot === 'object' ? snapshot.view : null
  if (!view || typeof view !== 'object') return previous
  const signedIn = view.status === 'credential-stored'
  const links = view.links && typeof view.links === 'object' ? view.links : {}
  if (!signedIn) {
    return { view, known: true, signedIn: false, links, balance: null, error: null, updatedAt: null }
  }
  const next = { ...previous, view, known: true, signedIn: true, links }
  const balance = classifyBalance(snapshot.details && snapshot.details.balance)
  if (balance.kind === 'ready') {
    return {
      ...next,
      balance: balance.balance,
      error: null,
      updatedAt: previous.updatedAt ?? Date.now(),
    }
  }
  if (balance.kind === 'failed') {
    return { ...next, error: previous.balance ? '余额刷新失败，显示上次结果' : '余额暂时无法获取' }
  }
  return next
}

function useAccount(ctx) {
  const [account, setAccount] = useState(() => initialAccountState(ctx))
  const [refreshing, setRefreshing] = useState(false)
  const mounted = useRef(false)
  const accountRef = useRef(account)
  const inFlight = useRef(null)
  const lastAttempt = useRef(0)
  accountRef.current = account

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    let dispose
    try {
      dispose = ctx.on('account-ui/change', (snapshot) => {
        if (!mounted.current) return
        setAccount((previous) => mergeAccountSnapshot(previous, snapshot))
      })
    } catch {
      /* A subscription failure must not take down the other cards. */
    }
    return () => {
      try {
        if (typeof dispose === 'function') dispose()
        else if (dispose && typeof dispose.dispose === 'function') dispose.dispose()
      } catch {
        /* ignore disposer errors */
      }
    }
  }, [ctx])

  const fetchBalance = useCallback(() => {
    if (inFlight.current) return inFlight.current
    if (!accountRef.current.signedIn) return Promise.resolve()
    lastAttempt.current = Date.now()
    const task = (async () => {
      try {
        if (!ctx.remote || !ctx.remote.account || typeof ctx.remote.account.getBalance !== 'function') {
          throw new Error('account remote is unavailable')
        }
        const locale = (ctx.locale && ctx.locale.getSnapshot && ctx.locale.getSnapshot().active) || 'zh'
        const metadata = ctx.accountUi.clientMetadata(locale)
        const result = await ctx.remote.account.getBalance(metadata)
        if (!mounted.current) return
        if (!result || !result.ok) throw new Error('balance query failed')
        const classified = classifyBalance(result.value)
        if (classified.kind !== 'ready') throw new Error('balance is not ready')
        setAccount((previous) => ({
          ...previous,
          balance: classified.balance,
          error: null,
          updatedAt: Date.now(),
        }))
      } catch {
        if (!mounted.current) return
        setAccount((previous) => ({
          ...previous,
          error: previous.balance ? '刷新失败，显示上次结果' : '余额暂时无法获取',
        }))
        // Ask the built-in account panel to make its own attempt as well.
        try {
          ctx.emit('account-ui/refresh')
        } catch {
          /* ignore */
        }
      }
    })()
    inFlight.current = task
    task.finally(() => {
      if (inFlight.current === task) inFlight.current = null
    })
    return task
  }, [ctx])

  const refresh = useCallback(
    async (manual) => {
      if (manual && mounted.current) setRefreshing(true)
      try {
        await fetchBalance()
      } finally {
        if (manual && mounted.current) setRefreshing(false)
      }
    },
    [fetchBalance],
  )

  useEffect(() => {
    if (!account.signedIn) return undefined
    refresh(false)
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') refresh(false)
    }, 30_000)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh(false)
    }
    const onFocus = () => {
      if (Date.now() - lastAttempt.current > 4_000) refresh(false)
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
    }
  }, [account.signedIn, refresh])

  return { ...account, refreshing, refresh: () => refresh(true) }
}

/* -------------------------------------------------------------------------- */
/* Live session activity                                                       */
/* -------------------------------------------------------------------------- */

const TOOL_VERBS = {
  pwsh: '运行命令',
  bash: '运行命令',
  shell: '运行命令',
  read: '读取文件',
  write: '写入文件',
  edit: '编辑文件',
  apply_patch: '编辑文件',
  grep: '搜索内容',
  glob: '查找文件',
  web_search: '检索网络',
  web_fetch: '读取网页',
  exa_search: '检索网络',
  exa_fetch: '读取网页',
  subagent: '调度子任务',
  subagent_fork: '调度子任务',
  task_board_run: '运行任务卡片',
  task_board_create: '创建任务卡片',
  task_board_get: '查看任务卡片',
  task_board_update: '更新任务卡片',
  task_board_list: '查看任务列表',
  todo_write: '更新任务清单',
  skill: '阅读技能说明',
  compress: '整理上下文',
  present: '交付文件',
}

function toolVerbFor(name) {
  return TOOL_VERBS[name] || `使用 ${name || '工具'}`
}

function toolDetailFor(name, rawArguments) {
  let args = rawArguments
  let target = ''
  if (name === 'apply_patch' && typeof rawArguments === 'string') {
    const match = rawArguments.match(/^\*\*\* (?:Update|Add|Delete|Move to) File: (.+)$/m)
    if (match) target = match[1]
  }
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args)
    } catch {
      if (target) {
        const patchTarget = cleanSnippet(target)
        return { text: truncate(patchTarget, 116), full: truncate(patchTarget, 320) }
      }
      const fallback = cleanSnippet(args)
      return { text: truncate(fallback, 116), full: truncate(fallback, 320) }
    }
  }
  if (!target && args && typeof args === 'object') {
    for (const key of ['command', 'cmd', 'file_path', 'path', 'pattern', 'query', 'url', 'description', 'prompt', 'task', 'title']) {
      if (typeof args[key] === 'string' && args[key].trim()) {
        target = args[key]
        break
      }
    }
  }
  if (!target) target = typeof rawArguments === 'string' ? rawArguments : ''
  const full = cleanSnippet(target)
  return { text: truncate(full, 116), full: truncate(full, 320) }
}

function unwrapEntry(entry) {
  if (!entry || typeof entry !== 'object') return null
  if (entry.type === 'event' || entry.type === 'transient') return entry.event || null
  if (entry.event && typeof entry.event === 'object') return entry.event
  return typeof entry.type === 'string' ? entry : null
}

function deriveActivity(windowSnapshot, running) {
  const entries = Array.isArray(windowSnapshot)
    ? windowSnapshot
    : Array.isArray(windowSnapshot && windowSnapshot.entries)
      ? windowSnapshot.entries
      : []
  let prompt = ''
  let startedAt = null
  let lastAt = null
  let lastAssistantAt = null
  let lastToolResultAt = null
  let lastLiveType = ''
  const pending = new Map()

  for (const entry of entries) {
    const event = unwrapEntry(entry)
    if (!event) continue
    const time = numeric(event.time)
    if (time > 0) lastAt = time
    switch (event.type) {
      case 'turn/start':
        startedAt = time || startedAt
        pending.clear()
        lastLiveType = ''
        break
      case 'turn/end':
        startedAt = null
        pending.clear()
        lastLiveType = ''
        break
      case 'user/message': {
        const data = event.data || {}
        if (data.source && data.source.kind !== 'user') break
        const text = textOfContent(data.content)
        if (text) prompt = text
        break
      }
      case 'assistant/live-chunk': {
        const chunk = event.data && event.data.chunk
        if (chunk && typeof chunk.type === 'string') lastLiveType = chunk.type
        break
      }
      case 'assistant/message':
        lastAssistantAt = time || lastAssistantAt
        lastLiveType = ''
        break
      case 'tool/call': {
        const data = event.data || {}
        const id = data.callId || data.toolCallId || data.id
        if (id) pending.set(String(id), { name: data.name || 'tool', arguments: data.arguments })
        break
      }
      case 'tool/result': {
        const data = event.data || {}
        const id =
          (data.message && data.message.toolCallId) || data.toolCallId || data.callId || data.id
        if (id) pending.delete(String(id))
        lastToolResultAt = time || lastToolResultAt
        break
      }
      default:
        break
    }
  }

  const pendingTools = Array.from(pending.values())
  const tool = pendingTools.length > 0 ? pendingTools[pendingTools.length - 1] : null
  let phase = ''
  let detail = ''
  let detailFull = ''
  let toolName = ''
  let toolVerb = ''

  if (tool) {
    toolName = tool.name
    toolVerb = toolVerbFor(tool.name)
    const result = toolDetailFor(tool.name, tool.arguments)
    detail = result.text
    detailFull = result.full
    phase = `正在${toolVerb}`
  } else if (running) {
    if (lastLiveType.includes('reasoning')) phase = '正在推理思考'
    else if (lastLiveType.includes('tool')) phase = '正在准备调用工具'
    else if (lastLiveType.includes('text')) phase = '正在组织回复'
    else if (lastAssistantAt && (!lastAt || lastAssistantAt === lastAt)) phase = '正在整理回复'
    else if (lastToolResultAt && lastToolResultAt === lastAt) phase = '正在理解工具结果'
    else phase = '正在思考下一步'
  }

  const cleanPrompt = prompt.trim()
  return {
    prompt: cleanPrompt,
    hasPrompt: Boolean(cleanPrompt),
    startedAt: running ? startedAt || lastAt || null : null,
    phase,
    detail,
    detailFull,
    toolName,
    toolVerb,
    pendingCount: pendingTools.length,
  }
}

function useSessionWindow(ctx, sessionId) {
  const [windowSnapshot, setWindowSnapshot] = useState(null)
  useEffect(() => {
    let alive = true
    let reference = null
    let dispose = null
    const update = () => {
      if (!alive) return
      try {
        const source = reference && reference.binding ? reference.binding.eventSource : null
        setWindowSnapshot(source ? source.getSnapshot() : null)
      } catch {
        /* The session may be switching or closing; the next retain will retry. */
      }
    }
    try {
      reference = ctx.sessions.retain(sessionId, { source: NAME, connection: true })
      update()
      Promise.resolve(reference.ready)
        .then(() => {
          if (!alive || !reference) return
          const source = reference.binding.eventSource
          dispose = source.subscribe(update)
          update()
        })
        .catch(() => {
          /* Keep the session-idle fallback when the log is unavailable. */
        })
    } catch {
      reference = null
    }
    return () => {
      alive = false
      try {
        if (typeof dispose === 'function') dispose()
        else if (dispose && typeof dispose.dispose === 'function') dispose.dispose()
      } catch {
        /* ignore */
      }
      try {
        if (reference && typeof reference.release === 'function') reference.release()
      } catch {
        /* ignore */
      }
    }
  }, [ctx, sessionId])
  return windowSnapshot
}

/* -------------------------------------------------------------------------- */
/* Icons — restrained line icons in the spirit of SF Symbols                   */
/* -------------------------------------------------------------------------- */

function Icon({ name, size = 18, strokeWidth = 1.75 }) {
  const props = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    focusable: 'false',
  }
  switch (name) {
    case 'wallet':
      return h(
        'svg',
        props,
        h('path', { key: 'body', d: 'M5 7.5h13.5A1.5 1.5 0 0 1 20 9v8.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5V6A1.5 1.5 0 0 1 5.5 4.5H17' }),
        h('path', { key: 'pocket', d: 'M20 11.5h-5.25a2 2 0 0 0 0 4H20' }),
        h('circle', { key: 'pin', cx: 16.8, cy: 13.5, r: 0.7, fill: 'currentColor', stroke: 'none' }),
      )
    case 'refresh':
      return h(
        'svg',
        props,
        h('path', { key: 'a', d: 'M19.2 8.2A8 8 0 0 0 5.1 6.1L4 7.5' }),
        h('path', { key: 'b', d: 'M4 3.5v4h4' }),
        h('path', { key: 'c', d: 'M4.8 15.8A8 8 0 0 0 18.9 17.9l1.1-1.4' }),
        h('path', { key: 'd', d: 'M20 20.5v-4h-4' }),
      )
    case 'arrow-up-right':
      return h(
        'svg',
        props,
        h('path', { key: 'a', d: 'M7 17 17 7' }),
        h('path', { key: 'b', d: 'M8 7h9v9' }),
      )
    case 'info':
      return h(
        'svg',
        props,
        h('circle', { key: 'ring', cx: 12, cy: 12, r: 8.5 }),
        h('path', { key: 'stem', d: 'M12 10.5v6' }),
        h('circle', { key: 'dot', cx: 12, cy: 7.4, r: 0.8, fill: 'currentColor', stroke: 'none' }),
      )
    case 'clock':
      return h(
        'svg',
        props,
        h('circle', { key: 'ring', cx: 12, cy: 12, r: 8 }),
        h('path', { key: 'hands', d: 'M12 7.5V12l3 2' }),
      )
    case 'activity':
      return h(
        'svg',
        props,
        h('path', { key: 'a', d: 'M3 12h4l2.2-5.5 4.2 11 2.4-5.5H21' }),
      )
    case 'check':
      return h(
        'svg',
        props,
        h('circle', { key: 'ring', cx: 12, cy: 12, r: 8 }),
        h('path', { key: 'tick', d: 'm8.5 12.1 2.3 2.3 4.8-5' }),
      )
    case 'coins':
      return h(
        'svg',
        props,
        h('ellipse', { key: 'top', cx: 12, cy: 7, rx: 7, ry: 3 }),
        h('path', { key: 'stack1', d: 'M5 7v5c0 1.65 3.13 3 7 3s7-1.35 7-3V7' }),
        h('path', { key: 'stack2', d: 'M5 12v5c0 1.65 3.13 3 7 3s7-1.35 7-3v-5' }),
      )
    case 'trend':
      return h(
        'svg',
        props,
        h('path', { key: 'line', d: 'M4 16.5 9.5 11l3.5 3.5L20 7.5' }),
        h('path', { key: 'head', d: 'M15 7.5h5v5' }),
      )
    case 'gauge':
      return h(
        'svg',
        props,
        h('path', { key: 'arc', d: 'M4.6 17.5a8.5 8.5 0 1 1 14.8 0' }),
        h('path', { key: 'needle', d: 'M12 13.5 15.8 9' }),
        h('circle', { key: 'pin', cx: 12, cy: 13.5, r: 1.4, fill: 'currentColor', stroke: 'none' }),
      )
    case 'shield':
      return h(
        'svg',
        props,
        h('path', { key: 'shield', d: 'M12 3.5 19 6v5.4c0 4.2-2.8 7.3-7 9.1-4.2-1.8-7-4.9-7-9.1V6l7-2.5Z' }),
        h('path', { key: 'tick', d: 'm9 12.1 2.1 2.1 4.2-4.4' }),
      )
    default:
      return null
  }
}

function BrandMark() {
  return h(
    'div',
    { className: 'das-brand-mark', 'aria-hidden': true },
    h(
      'svg',
      { width: 23, height: 23, viewBox: '0 0 24 24', fill: 'none' },
      h('path', {
        d: 'M19 9.2A8.1 8.1 0 1 0 19.4 14',
        stroke: 'rgba(255,255,255,.96)',
        strokeWidth: 2.1,
        strokeLinecap: 'round',
      }),
      h('path', {
        d: 'M7.5 12.4 10.6 15.5 17 9',
        stroke: '#fff',
        strokeWidth: 2.15,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
    ),
  )
}

/* -------------------------------------------------------------------------- */
/* Cards                                                                       */
/* -------------------------------------------------------------------------- */

function Header() {
  return h(
    'header',
    { className: 'das-header' },
    h(BrandMark),
    h(
      'div',
      { className: 'das-heading' },
      h('h1', { className: 'das-title' }, '用量与钱包'),
      h('p', { className: 'das-subtitle' }, 'DeepSeek · 实时账单'),
    ),
    h(
      'span',
      { className: 'das-live-chip', title: '用量与余额会自动刷新' },
      h('span', { className: 'das-live-dot', 'aria-hidden': true }),
      '实时',
    ),
  )
}

function SpendCard({ spend, usage }) {
  const totalTokens = totalTokensOf(usage)
  return h(
    'section',
    { className: 'das-card das-hero-card', 'aria-labelledby': 'das-spend-title' },
    h('div', { className: 'das-hero-orb', 'aria-hidden': true }),
    h('div', { className: 'das-hero-ring', 'aria-hidden': true }),
    h(
      'div',
      { className: 'das-hero-content' },
      h(
        'div',
        { className: 'das-hero-head' },
        h(
          'div',
          { className: 'das-hero-label', id: 'das-spend-title' },
          h(Icon, { name: 'trend', size: 15, strokeWidth: 1.9 }),
          h('span', null, '本会话已花费'),
        ),
        h('span', { className: 'das-estimate-chip' }, '估算'),
      ),
      h(
        'div',
        { className: 'das-cost', 'aria-label': `预计已花费 ${formatCny(spend.amount)}` },
        h('span', { className: 'das-currency' }, '¥'),
        h('span', { className: 'das-cost-number' }, formatCostNumber(spend.amount)),
      ),
      h(
        'p',
        { className: 'das-hero-caption' },
        spend.hasUnpriced ? '部分模型暂未定价，金额仅供参考' : '随每次回复实时更新',
      ),
      h('div', { className: 'das-hero-divider' }),
      h(
        'div',
        { className: 'das-stats' },
        h(
          'div',
          { className: 'das-stat', title: `${formatInteger(totalTokens)} Token` },
          h('span', { className: 'das-stat-value' }, totalTokens > 0 ? formatInteger(totalTokens) : '0'),
          h(
            'span',
            { className: 'das-stat-label' },
            h(Icon, { name: 'coins', size: 13 }),
            '总 Token',
          ),
        ),
        h('div', { className: 'das-stat-separator', 'aria-hidden': true }),
        h(
          'div',
          { className: 'das-stat', title: '本会话的模型请求次数' },
          h(
            'span',
            { className: 'das-stat-value' },
            spend.requests === null ? '—' : formatInteger(spend.requests),
          ),
          h(
            'span',
            { className: 'das-stat-label' },
            h(Icon, { name: 'activity', size: 13 }),
            '请求次数',
          ),
        ),
      ),
      h(
        'p',
        { className: 'das-rate-note', title: RATE_NOTE },
        h(Icon, { name: 'info', size: 12, strokeWidth: 1.9 }),
        h('span', null, '按官方公开价估算 · 实际以账单为准'),
      ),
    ),
  )
}

function Wallets({ balance }) {
  const main = balance.wallets.length > 0 ? balance.wallets : null
  const bonus = balance.bonusWallets.filter((wallet) => numeric(wallet.balance) !== 0)
  const mainText = main
    ? main.map(formatWallet).filter(Boolean).join(' · ')
    : formatWallet({ currency: 'CNY', balance: '0' })
  const bonusText = bonus.map(formatWallet).filter(Boolean).join(' · ')
  return h(
    React.Fragment,
    null,
    h('div', { className: 'das-balance-amount', 'aria-label': `可用余额 ${mainText}` }, mainText),
    h(
      'div',
      { className: 'das-balance-meta' },
      h('span', null, '可用余额'),
      bonusText ? h('span', { className: 'das-bonus' }, `赠送余额 ${bonusText}`) : null,
    ),
  )
}

function BalanceCard({ ctx, account }) {
  const known = account.known !== false
  const signedIn = account.signedIn
  const topUpUrl = (account.links && account.links.topUpUrl) || TOP_UP_FALLBACK
  const loading = signedIn && !account.balance && !account.error
  let body

  if (!known) {
    body = h(
      'div',
      { className: 'das-balance-loading', 'aria-busy': true, 'aria-label': '正在读取账户信息' },
      h('div', { className: 'das-skeleton das-skeleton-amount' }),
      h('p', { className: 'das-placeholder-copy' }, '正在读取账户信息…'),
    )
  } else if (!signedIn) {
    body = h(
      'div',
      { className: 'das-balance-placeholder' },
      h('div', { className: 'das-placeholder-title' }, '登录后查看余额'),
      h('p', { className: 'das-placeholder-copy' }, '此面板会在你登录 DeepSeek 账号后自动同步。'),
    )
  } else if (loading) {
    body = h(
      'div',
      { className: 'das-balance-loading', 'aria-busy': true, 'aria-label': '正在获取余额' },
      h('div', { className: 'das-skeleton das-skeleton-amount' }),
      h('p', { className: 'das-placeholder-copy' }, '正在同步账户余额…'),
    )
  } else if (account.balance) {
    body = h(Wallets, { balance: account.balance })
  } else {
    body = h(
      'div',
      { className: 'das-balance-placeholder' },
      h('div', { className: 'das-placeholder-title' }, '暂时无法读取余额'),
      h('p', { className: 'das-placeholder-copy' }, '点按右上角刷新，稍后再试。'),
    )
  }

  let syncLabel = ''
  if (signedIn) {
    if (account.refreshing) syncLabel = '正在刷新…'
    else if (account.updatedAt) syncLabel = `更新于 ${formatClock(account.updatedAt)}`
    else if (!account.error) syncLabel = '等待同步'
  }

  return h(
    'section',
    { className: 'das-card das-balance-card', 'aria-labelledby': 'das-balance-title' },
    h(
      'div',
      { className: 'das-card-head' },
      h(
        'div',
        { className: 'das-card-label' },
        h('span', { className: 'das-icon-well' }, h(Icon, { name: 'wallet', size: 16 })),
        h('span', { id: 'das-balance-title' }, '账户余额'),
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'das-refresh',
          'data-refreshing': account.refreshing ? 'true' : 'false',
          'aria-label': '刷新余额',
          title: '刷新余额',
          disabled: !signedIn || account.refreshing,
          onClick: account.refresh,
        },
        h(Icon, { name: 'refresh', size: 16, strokeWidth: 1.85 }),
      ),
    ),
    body,
    account.error && account.balance
      ? h('p', { className: 'das-inline-error', role: 'status' }, account.error)
      : null,
    h(
      'div',
      { className: 'das-sync-row' },
      h(
        'span',
        { className: 'das-sync-time', role: 'status', 'aria-live': 'polite' },
        syncLabel,
      ),
      h(
        'span',
        { className: 'das-sync-mode', title: '每 30 秒自动查询，回到此页面时也会刷新' },
        h('span', { className: 'das-sync-dot', 'aria-hidden': true }),
        '自动同步',
      ),
    ),
    h(
      'a',
      {
        className: 'das-topup',
        href: topUpUrl,
        target: '_blank',
        rel: 'noopener noreferrer',
        title: '打开 DeepSeek 开放平台充值余额',
        'aria-label': '充值余额，将打开 DeepSeek 开放平台',
      },
      h('span', null, signedIn ? '充值余额' : '前往充值'),
      h(Icon, { name: 'arrow-up-right', size: 17, strokeWidth: 2 }),
    ),
    h(
      'p',
      { className: 'das-topup-note' },
      h(Icon, { name: 'shield', size: 12, strokeWidth: 1.9 }),
      h('span', null, '安全跳转至 DeepSeek 官方充值页'),
    ),
  )
}

function ActivityBars() {
  return h(
    'span',
    { className: 'das-bars', 'aria-hidden': true },
    h('span', null),
    h('span', null),
    h('span', null),
    h('span', null),
  )
}

function TaskCard({ running, activity, elapsed, embedded = false }) {
  const hasPrompt = activity.hasPrompt
  const title = hasPrompt ? activity.prompt : running ? '正在准备这一轮任务' : '还没有进行中的任务'
  return h(
    'section',
    embedded
      ? { className: 'das-embed-card das-embed-task', 'aria-label': '现在在做什么' }
      : { className: 'das-card das-task-card', 'aria-labelledby': 'das-task-title' },
    h(
      'div',
      { className: 'das-card-head' },
      h(
        'div',
        { className: 'das-card-label' },
        h('span', { className: 'das-icon-well' }, h(Icon, { name: 'gauge', size: 16 })),
        h('span', { id: embedded ? undefined : 'das-task-title' }, '现在在做什么'),
      ),
      h(
        'span',
        { className: 'das-status', 'data-running': running ? 'true' : 'false', role: 'status' },
        running ? h(ActivityBars) : h('span', { className: 'das-status-dot', 'aria-hidden': true }),
        running ? '运行中' : '空闲',
      ),
    ),
    h(
      'div',
      { className: 'das-task-body' },
      h(
        'div',
        { className: 'das-task-kicker' },
        running ? (elapsed !== null ? `正在执行 · 本轮用时 ${formatDuration(elapsed)}` : '正在执行') : hasPrompt ? '最近任务' : '等待开始',
      ),
      h(
        'p',
        {
          className: 'das-task-title',
          title: hasPrompt ? truncate(activity.prompt, 400) : undefined,
        },
        title,
      ),
      running
        ? h(
            React.Fragment,
            null,
            h(
              'div',
              { className: 'das-task-step' },
              h(ActivityBars),
              h('span', { className: 'das-task-phase', 'aria-live': 'polite' }, activity.phase || '正在推进任务'),
              activity.pendingCount > 1
                ? h('span', { className: 'das-task-count' }, `+${activity.pendingCount - 1}`)
                : null,
            ),
            activity.detail
              ? h('code', { className: 'das-task-detail', title: activity.detailFull }, activity.detail)
              : null,
          )
        : h(
            'p',
            { className: 'das-task-hint' },
            hasPrompt ? '这一轮已经结束。发一条新消息，进度会实时出现在这里。' : '发一条消息，这里会实时显示当前步骤。',
          ),
    ),
  )
}

/*
 * Compact wallet content for DSH's native session panel. The panel already
 * supplies the section title, border, collapse control and scroll container,
 * so these cards only carry the live data and actions.
 */
function EmbeddedSpend({ spend, usage }) {
  const totalTokens = totalTokensOf(usage)
  return h(
    'section',
    { className: 'das-embed-card das-embed-spend', 'aria-label': '本会话已花费' },
    h('div', { className: 'das-hero-orb', 'aria-hidden': true }),
    h('div', { className: 'das-hero-ring', 'aria-hidden': true }),
    h(
      'div',
      { className: 'das-embed-spend-content' },
      h(
        'div',
        { className: 'das-embed-spend-top' },
        h(
          'span',
          { className: 'das-embed-spend-label' },
          h(Icon, { name: 'trend', size: 13, strokeWidth: 1.9 }),
          h('span', null, '本会话已花费'),
        ),
        h(
          'span',
          { className: 'das-embed-chips' },
          h(
            'span',
            { className: 'das-embed-live', title: '每次回复后自动更新' },
            h('span', { className: 'das-live-dot', 'aria-hidden': true }),
            '实时',
          ),
          h('span', { className: 'das-estimate-chip', title: RATE_NOTE }, '估算'),
        ),
      ),
      h(
        'div',
        { className: 'das-cost das-embed-cost', 'aria-label': `预计已花费 ${formatCny(spend.amount)}` },
        h('span', { className: 'das-currency' }, '¥'),
        h('span', { className: 'das-cost-number' }, formatCostNumber(spend.amount)),
      ),
      h(
        'p',
        { className: 'das-hero-caption das-embed-caption' },
        spend.hasUnpriced ? '部分模型暂未定价，金额仅供参考' : '随每次回复实时更新',
      ),
      h('div', { className: 'das-hero-divider das-embed-divider', 'aria-hidden': true }),
      h(
        'div',
        { className: 'das-stats das-embed-stats' },
        h(
          'div',
          { className: 'das-stat', title: `${formatInteger(totalTokens)} Token` },
          h('span', { className: 'das-stat-value' }, totalTokens > 0 ? formatInteger(totalTokens) : '0'),
          h('span', { className: 'das-stat-label' }, h(Icon, { name: 'coins', size: 11 }), '总 Token'),
        ),
        h('div', { className: 'das-stat-separator', 'aria-hidden': true }),
        h(
          'div',
          { className: 'das-stat', title: '本会话的模型请求次数' },
          h(
            'span',
            { className: 'das-stat-value' },
            spend.requests === null ? '—' : formatInteger(spend.requests),
          ),
          h('span', { className: 'das-stat-label' }, h(Icon, { name: 'activity', size: 11 }), '请求次数'),
        ),
      ),
    ),
  )
}

function EmbeddedBalance({ account }) {
  const known = account.known !== false
  const signedIn = account.signedIn
  const topUpUrl = (account.links && account.links.topUpUrl) || TOP_UP_FALLBACK
  const loading = signedIn && !account.balance && !account.error
  let body

  if (!known) {
    body = h(
      'div',
      { className: 'das-balance-loading', 'aria-busy': true, 'aria-label': '正在读取账户信息' },
      h('div', { className: 'das-skeleton das-skeleton-amount' }),
      h('p', { className: 'das-placeholder-copy' }, '正在读取账户信息…'),
    )
  } else if (!signedIn) {
    body = h(
      'div',
      { className: 'das-balance-placeholder' },
      h('div', { className: 'das-placeholder-title' }, '登录后查看余额'),
      h('p', { className: 'das-placeholder-copy' }, '登录 DeepSeek 账号后自动同步。'),
    )
  } else if (loading) {
    body = h(
      'div',
      { className: 'das-balance-loading', 'aria-busy': true, 'aria-label': '正在获取余额' },
      h('div', { className: 'das-skeleton das-skeleton-amount' }),
      h('p', { className: 'das-placeholder-copy' }, '正在同步账户余额…'),
    )
  } else if (account.balance) {
    body = h(Wallets, { balance: account.balance })
  } else {
    body = h(
      'div',
      { className: 'das-balance-placeholder' },
      h('div', { className: 'das-placeholder-title' }, '暂时无法读取余额'),
      h('p', { className: 'das-placeholder-copy' }, '点按右上角刷新，稍后再试。'),
    )
  }

  let syncLabel = ''
  if (signedIn) {
    if (account.refreshing) syncLabel = '正在刷新…'
    else if (account.updatedAt) syncLabel = `更新于 ${formatClock(account.updatedAt)}`
    else if (!account.error) syncLabel = '等待同步'
  }

  return h(
    'section',
    { className: 'das-embed-card das-embed-balance', 'aria-label': '账户余额' },
    h(
      'div',
      { className: 'das-card-head' },
      h(
        'div',
        { className: 'das-card-label' },
        h('span', { className: 'das-icon-well' }, h(Icon, { name: 'wallet', size: 16 })),
        h('span', null, '账户余额'),
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'das-refresh',
          'data-refreshing': account.refreshing ? 'true' : 'false',
          'aria-label': '刷新余额',
          title: '刷新余额',
          disabled: !signedIn || account.refreshing,
          onClick: account.refresh,
        },
        h(Icon, { name: 'refresh', size: 15, strokeWidth: 1.85 }),
      ),
    ),
    h(
      'div',
      { className: 'das-embed-balance-main' },
      h('div', { className: 'das-embed-balance-info' }, body),
      h(
        'a',
        {
          className: 'das-topup das-embed-topup',
          href: topUpUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          title: '安全跳转至 DeepSeek 官方充值页',
          'aria-label': '充值余额，将打开 DeepSeek 开放平台',
        },
        h('span', null, signedIn ? '充值余额' : '前往充值'),
        h(Icon, { name: 'arrow-up-right', size: 13, strokeWidth: 2 }),
      ),
    ),
    account.error && account.balance
      ? h('p', { className: 'das-inline-error', role: 'status' }, account.error)
      : null,
    h(
      'div',
      { className: 'das-sync-row' },
      h(
        'span',
        { className: 'das-sync-time', role: 'status', 'aria-live': 'polite' },
        syncLabel,
      ),
      h(
        'span',
        { className: 'das-sync-mode', title: '每 30 秒自动查询，回到此页面时也会刷新' },
        h('span', { className: 'das-sync-dot', 'aria-hidden': true }),
        '自动同步',
      ),
    ),
  )
}

function EmbeddedWallet(props) {
  const { ctx, sessionId, useSession, useProjection, useTheme } = props
  const running = Boolean(useSession((session) => Boolean(session && session.running)))
  const usage = useProjection('tokenUsage', (value) => value) || ZERO_USAGE
  const contextActivity = useProjection('contextActivity', (value) => value) || null
  const theme = typeof useTheme === 'function' ? useTheme((snapshot) => snapshot.active.colorScheme) : 'dark'
  const scheme = THEME_LABELS[theme] || 'dark'
  const windowSnapshot = useSessionWindow(ctx, sessionId)
  const activity = useMemo(() => deriveActivity(windowSnapshot, running), [windowSnapshot, running])
  const spend = useMemo(
    () => deriveSpend(contextActivity, usage, Date.now()),
    [contextActivity, usage],
  )
  const account = useAccount(ctx)
  const [clock, setClock] = useState(() => Date.now())

  useEffect(() => {
    if (!running) return undefined
    setClock(Date.now())
    const timer = window.setInterval(() => setClock(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])

  const elapsed =
    running && activity.startedAt !== null ? Math.max(0, clock - activity.startedAt) : null

  return h(
    'div',
    {
      className: 'das-root das-embed',
      'data-das-theme': scheme,
      'data-das-embedded': 'true',
      'aria-label': 'DeepSeek 用量与钱包',
    },
    h(
      'div',
      { className: 'das-embed-body' },
      h(EmbeddedSpend, { spend, usage }),
      h(EmbeddedBalance, { account }),
      h(TaskCard, { running, activity, elapsed, embedded: true }),
    ),
  )
}

function useStoreValue(store) {
  const subscribe = useCallback(
    (onStoreChange) => {
      if (!store || typeof store.subscribe !== 'function') return () => {}
      let off
      try {
        off = store.subscribe(onStoreChange)
      } catch {
        return () => {}
      }
      if (typeof off === 'function') return off
      if (off && typeof off.dispose === 'function') {
        return () => {
          try {
            off.dispose()
          } catch {
            /* ignore cleanup failures */
          }
        }
      }
      return () => {}
    },
    [store],
  )
  const getSnapshot = useCallback(() => {
    if (!store) return undefined
    try {
      return typeof store.getSnapshot === 'function' ? store.getSnapshot() : store
    } catch {
      return undefined
    }
  }, [store])
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

function useThemeScheme(ctx) {
  const read = useCallback(() => {
    try {
      const snapshot = ctx.theme.getTheme()
      return THEME_LABELS[snapshot.active.colorScheme] || 'dark'
    } catch {
      return 'dark'
    }
  }, [ctx])
  const [scheme, setScheme] = useState(read)
  useEffect(() => {
    setScheme(read())
    let off = null
    try {
      off = ctx.on('theme/change', () => setScheme(read()))
    } catch {
      off = null
    }
    return () => {
      try {
        if (typeof off === 'function') off()
        else if (off && typeof off.dispose === 'function') off.dispose()
      } catch {
        /* ignore theme listener cleanup */
      }
    }
  }, [ctx, read])
  return scheme
}

function RailGauge({ tone, ratio, label, money, share, sizeClass = '' }) {
  const spending = tone === 'spend'
  const gradientId = `das-wb-grad-${tone}`
  const fraction = Math.max(0, Math.min(1, numeric(ratio)))
  const dash = `${(fraction * 100).toFixed(2)} 100`
  let tip = null
  if (fraction > 0) {
    const angle = ((-90 + 360 * fraction) * Math.PI) / 180
    tip = { x: 72 + 60 * Math.cos(angle), y: 72 + 60 * Math.sin(angle) }
  }
  return h(
    'div',
    { className: `das-wb-gauge das-wb-gauge--${tone}`, role: 'img', 'aria-label': label },
    h(
      'svg',
      { viewBox: '0 0 144 144', 'aria-hidden': true, focusable: 'false' },
      h(
        'defs',
        null,
        h(
          'linearGradient',
          spending
            ? { id: gradientId, x1: 20, y1: 100, x2: 124, y2: 32, gradientUnits: 'userSpaceOnUse' }
            : { id: gradientId, x1: 14, y1: 36, x2: 129, y2: 110, gradientUnits: 'userSpaceOnUse' },
          spending
            ? [
                h('stop', { key: 'a', offset: '0', stopColor: '#ffd67a' }),
                h('stop', { key: 'b', offset: '.48', stopColor: '#ffad56' }),
                h('stop', { key: 'c', offset: '1', stopColor: '#ff7468' }),
              ]
            : [
                h('stop', { key: 'a', offset: '0', stopColor: '#9bfbe4' }),
                h('stop', { key: 'b', offset: '.48', stopColor: '#48e4ca' }),
                h('stop', { key: 'c', offset: '1', stopColor: '#2eb9ff' }),
              ],
        ),
      ),
      h('circle', { className: 'das-wb-track', cx: 72, cy: 72, r: 60 }),
      h(
        'g',
        { transform: 'rotate(-90 72 72)' },
        h('circle', {
          className: `das-wb-arc das-wb-arc--${tone}`,
          cx: 72,
          cy: 72,
          r: 60,
          pathLength: 100,
          strokeDasharray: dash,
        }),
      ),
      tip
        ? h('circle', {
            className: `das-wb-tip das-wb-tip--${tone}`,
            cx: tip.x.toFixed(2),
            cy: tip.y.toFixed(2),
            r: 1.9,
          })
        : null,
    ),
    h(
      'div',
      { className: 'das-wb-gauge-copy' },
      h(
        'div',
        { className: `das-wb-money ${sizeClass}`.trim() },
        money.prefix ? h('span', { className: 'das-wb-prefix' }, money.prefix) : null,
        money.symbol ? h('span', { className: 'das-wb-currency' }, money.symbol) : null,
        h('span', { className: 'das-wb-num' }, money.amount),
      ),
      h('div', { className: 'das-wb-share' }, share),
    ),
  )
}

function moneySizeClass(money) {
  const length = `${money.prefix || ''}${money.amount || ''}`.length
  if (length >= 10) return 'das-wb-money--xs'
  if (length >= 8) return 'das-wb-money--sm'
  return ''
}

function RailWallet({ spend, usage, account }) {
  const model = walletShareModel(spend.amount, account)
  const spendMoney = { prefix: '', symbol: '¥', amount: formatCostNumber(model.spend) }
  const balanceMoney = model.hasBalance
    ? model.walletParts
    : { prefix: '', symbol: '', amount: '—' }
  const totalTokens = totalTokensOf(usage)
  const tokensText = formatInteger(totalTokens)
  const requestsText = spend.requests === null ? '—' : formatInteger(spend.requests)
  const topUpUrl = (account.links && account.links.topUpUrl) || TOP_UP_FALLBACK
  const refreshing = Boolean(account.refreshing)
  const bonusList =
    account.balance && Array.isArray(account.balance.bonusWallets)
      ? account.balance.bonusWallets.filter((wallet) => numeric(wallet.balance) !== 0)
      : []
  const bonusText = bonusList.map(formatWallet).filter(Boolean).join(' · ')
  let syncText = '等待同步'
  if (account.known === false) syncText = '正在读取…'
  else if (!account.signedIn) syncText = '登录后查看余额'
  else if (refreshing) syncText = '正在刷新…'
  else if (account.updatedAt) syncText = `更新于 ${formatClock(account.updatedAt)}`
  else if (account.error) syncText = '稍后重试'
  const spendLabel = `本会话花费 ${formatCny(model.spend)}${
    model.hasBalance ? `，占合计 ${model.spendPct}%` : ''
  }`
  const balanceLabel = `账户余额 ${model.hasBalance ? model.walletParts.full : '尚未同步'}${
    model.hasBalance ? `，占合计 ${model.balancePct}%` : ''
  }`

  return h(
    'section',
    { className: 'das-wb-card', 'aria-label': '本会话花费与账户余额双环' },
    h(
      'div',
      { className: 'das-wb-rings' },
      h(
        'div',
        { className: 'das-wb-metric' },
        h(
          'div',
          { className: 'das-wb-metric-label' },
          h('span', { className: 'das-wb-legend das-wb-legend--spend', 'aria-hidden': true }),
          '本会话花费',
          h('span', { className: 'das-wb-estimate', title: RATE_NOTE }, '估算'),
        ),
        h(RailGauge, {
          tone: 'spend',
          ratio: model.spendRatio,
          label: spendLabel,
          money: spendMoney,
          share: model.spendCaption,
          sizeClass: moneySizeClass(spendMoney),
        }),
      ),
      h(
        'div',
        { className: 'das-wb-metric' },
        h(
          'div',
          { className: 'das-wb-metric-label' },
          h('span', { className: 'das-wb-legend das-wb-legend--balance', 'aria-hidden': true }),
          '账户余额',
        ),
        h(RailGauge, {
          tone: 'balance',
          ratio: model.balanceRatio,
          label: balanceLabel,
          money: balanceMoney,
          share: model.balanceCaption,
          sizeClass: moneySizeClass(balanceMoney),
        }),
      ),
    ),
    h(
      'div',
      { className: 'das-wb-ledger' },
      h(
        'div',
        { className: 'das-wb-row das-wb-row--metrics' },
        h(
          'div',
          { className: 'das-wb-cell das-wb-cell--tokens', title: `${tokensText} Token` },
          h(
            'span',
            { className: 'das-wb-label' },
            h(Icon, { name: 'coins', size: 11.5, strokeWidth: 1.45 }),
            h('span', null, '总 Tokens'),
          ),
          h('span', { className: 'das-wb-value' }, tokensText),
        ),
        h(
          'div',
          { className: 'das-wb-cell das-wb-cell--requests', title: '本会话的模型请求次数' },
          h(
            'span',
            { className: 'das-wb-label' },
            h(Icon, { name: 'activity', size: 11.5, strokeWidth: 1.45 }),
            h('span', null, '请求次数'),
          ),
          h('span', { className: 'das-wb-value' }, requestsText),
        ),
      ),
      h(
        'div',
        { className: 'das-wb-row das-wb-row--sync' },
        h(
          'span',
          { className: 'das-wb-sync' },
          h('span', { className: 'das-wb-dot', 'aria-hidden': true }),
          '自动同步',
        ),
        h(
          'span',
          { className: 'das-wb-meta' },
          h(
            'span',
            { className: 'das-wb-updated', role: 'status', 'aria-live': 'polite' },
            syncText,
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'das-wb-refresh',
              'data-refreshing': refreshing ? 'true' : 'false',
              disabled: refreshing || !account.signedIn,
              'aria-label': '刷新账户余额',
              title: '刷新账户余额',
              onClick: () => {
                if (!refreshing && account.signedIn) account.refresh()
              },
            },
            h(Icon, { name: 'refresh', size: 11, strokeWidth: 1.9 }),
          ),
        ),
      ),
      bonusText
        ? h('div', { className: 'das-wb-bonus' }, `赠送余额 ${bonusText}`)
        : null,
      account.error
        ? h('div', { className: 'das-wb-error', role: 'status' }, account.error)
        : null,
    ),
    h(
      'div',
      { className: 'das-wb-foot' },
      h(
        'a',
        {
          className: 'das-wb-topup',
          href: topUpUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          title: '打开 DeepSeek 官方充值页',
        },
        '充值余额',
        h(Icon, { name: 'arrow-up-right', size: 12, strokeWidth: 1.85 }),
      ),
      h(
        'span',
        {
          className: 'das-wb-note',
          title: spend.hasUnpriced ? '当前有模型缺少公开价目，金额仅供参考' : RATE_NOTE,
        },
        spend.hasUnpriced ? '部分模型未定价 · 以账单为准' : '按公开价估算 · 以账单为准',
      ),
    ),
  )
}

function WalletPanel({ ctx, sessionId, account }) {
  const scheme = useThemeScheme(ctx)
  const listState = useStoreValue(ctx.sessions.list)
  const bindingInfo = useMemo(() => {
    try {
      const binding = ctx.sessions.binding(sessionId)
      return { binding, session: (binding && binding.session) || null }
    } catch {
      return { binding: null, session: null }
    }
  }, [ctx, sessionId, listState])
  const sessionSnapshot = useStoreValue(bindingInfo.session)
  const row = listState && listState.byId ? listState.byId[sessionId] : null
  const running =
    row && typeof row.running === 'boolean'
      ? row.running
      : Boolean(sessionSnapshot && sessionSnapshot.running)
  const usageFace = useMemo(() => {
    try {
      const projections =
        bindingInfo.session && bindingInfo.session.projections
      return projections ? projections.faceOf('tokenUsage') : null
    } catch {
      return null
    }
  }, [bindingInfo.session])
  const activityFace = useMemo(() => {
    try {
      const projections =
        bindingInfo.session && bindingInfo.session.projections
      return projections ? projections.faceOf('contextActivity') : null
    } catch {
      return null
    }
  }, [bindingInfo.session])
  const usageValue = useStoreValue(usageFace)
  const activityValue = useStoreValue(activityFace)
  const usage = usageValue || ZERO_USAGE
  const contextActivity = activityValue || null
  const windowSnapshot = useSessionWindow(ctx, sessionId)
  const activity = useMemo(
    () => deriveActivity(windowSnapshot, running),
    [windowSnapshot, running],
  )
  const spend = useMemo(
    () => deriveSpend(contextActivity, usage, Date.now()),
    [contextActivity, usage],
  )
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => {
    setClock(Date.now())
    if (!running) return undefined
    const timer = window.setInterval(() => setClock(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running, sessionId])
  const elapsed =
    running && activity.startedAt !== null ? Math.max(0, clock - activity.startedAt) : null

  return h(
    'section',
    {
      className: 'das-root das-embed das-rail',
      'data-das-theme': scheme,
      'data-das-rail': 'true',
      'aria-label': 'DeepSeek 用量与钱包',
    },
    h(
      'header',
      { className: 'das-rail-head' },
      h(BrandMark),
      h(
        'div',
        { className: 'das-rail-heading' },
        h('h1', { className: 'das-rail-title' }, '用量与钱包'),
        h('p', { className: 'das-rail-subtitle' }, 'DeepSeek · 实时账单'),
      ),
      h(
        'span',
        { className: 'das-rail-live', title: '用量与余额会自动刷新' },
        h('span', { className: 'das-live-dot', 'aria-hidden': true }),
        '实时',
      ),
    ),
    h(RailWallet, { spend, usage, account }),
    h(TaskCard, { running, activity, elapsed, embedded: true }),
  )
}

function walletDockSummary(spend, account) {
  const model = walletShareModel(spend.amount, account)
  const spendText = `¥${formatCostNumber(model.spend)}`
  const balanceText = model.hasBalance ? model.walletParts.full : '—'
  const ariaLabel = `用量与钱包：本会话花费 ${formatCny(model.spend)}，${
    model.hasBalance ? `账户余额 ${model.walletParts.full}` : '账户余额尚未同步'
  }`
  return { model, spendText, balanceText, ariaLabel }
}

function walletPopoverAnchor(rect, viewportWidth, viewportHeight) {
  const margin = 12
  const gap = 10
  const width = Math.max(180, Math.min(360, viewportWidth - margin * 2))
  const rightEdge = Math.min(viewportWidth - margin, Math.max(margin, rect.right))
  const left = Math.max(margin, Math.min(rightEdge - width, viewportWidth - width - margin))
  const bottom = Math.max(margin, viewportHeight - rect.top + gap)
  const roomAbove = rect.top - gap - margin
  const maxHeight = Math.max(180, Math.min(viewportHeight - margin * 2, roomAbove))
  return {
    left: Math.round(left),
    bottom: Math.round(bottom),
    width: Math.floor(width),
    maxHeight: Math.floor(maxHeight),
  }
}

function shouldOpenWallet(previous, nextSessionId, running) {
  if (!previous || previous.sessionId !== nextSessionId) return Boolean(running)
  return Boolean(running) && !previous.running
}

function WalletDockGlyph({ model }) {
  const spendArc = Math.max(0, Math.min(100, numeric(model.spendRatio) * 100))
  const balanceArc = Math.max(0, Math.min(100, numeric(model.balanceRatio) * 100))
  return h(
    'svg',
    {
      className: 'das-wallet-dock-glyph',
      viewBox: '0 0 18 18',
      width: 15,
      height: 15,
      'aria-hidden': true,
      focusable: 'false',
    },
    h('circle', { className: 'das-wallet-dock-track', cx: 9, cy: 9, r: 6.35 }),
    spendArc > 0
      ? h('circle', {
          className: 'das-wallet-dock-arc das-wallet-dock-arc--spend',
          cx: 9,
          cy: 9,
          r: 6.35,
          pathLength: 100,
          strokeDasharray: `${spendArc} ${100 - spendArc}`,
          transform: 'rotate(-90 9 9)',
        })
      : null,
    balanceArc > 0
      ? h('circle', {
          className: 'das-wallet-dock-arc das-wallet-dock-arc--balance',
          cx: 9,
          cy: 9,
          r: 6.35,
          pathLength: 100,
          strokeDasharray: `${balanceArc} ${100 - balanceArc}`,
          strokeDashoffset: -spendArc,
          transform: 'rotate(-90 9 9)',
        })
      : null,
  )
}

/*
 * Composer footer entry. It sits after DSH's cache-hit reading and before its
 * context meter, and opens the full wallet as a body-level popover so the
 * sticky composer's containing block cannot clip it.
 */
function WalletDock({ ctx, sessionId }) {
  const scheme = useThemeScheme(ctx)
  const listState = useStoreValue(ctx.sessions.list)
  const bindingInfo = useMemo(() => {
    try {
      const binding = ctx.sessions.binding(sessionId)
      return { binding, session: (binding && binding.session) || null }
    } catch {
      return { binding: null, session: null }
    }
  }, [ctx, sessionId, listState])
  const sessionSnapshot = useStoreValue(bindingInfo.session)
  const row = listState && listState.byId ? listState.byId[sessionId] : null
  const running =
    row && typeof row.running === 'boolean'
      ? row.running
      : Boolean(sessionSnapshot && sessionSnapshot.running)
  const usageFace = useMemo(() => {
    try {
      return bindingInfo.session && bindingInfo.session.projections
        ? bindingInfo.session.projections.faceOf('tokenUsage')
        : null
    } catch {
      return null
    }
  }, [bindingInfo.session])
  const activityFace = useMemo(() => {
    try {
      return bindingInfo.session && bindingInfo.session.projections
        ? bindingInfo.session.projections.faceOf('contextActivity')
        : null
    } catch {
      return null
    }
  }, [bindingInfo.session])
  const usageValue = useStoreValue(usageFace)
  const activityValue = useStoreValue(activityFace)
  const usage = usageValue || ZERO_USAGE
  const spend = useMemo(
    () => deriveSpend(activityValue || null, usage, Date.now()),
    [activityValue, usage],
  )
  const account = useAccount(ctx)
  const summary = walletDockSummary(spend, account)
  const [open, setOpen] = useState(false)
  const transition = useRef({ sessionId: null, running: false })
  const triggerRef = useRef(null)
  const panelRef = useRef(null)
  const [anchor, setAnchor] = useState(null)

  useEffect(() => {
    const previous = transition.current
    if (shouldOpenWallet(previous, sessionId, running)) setOpen(true)
    transition.current = { sessionId, running }
  }, [sessionId, running])

  useEffect(() => {
    if (!open) return undefined
    let frame = 0
    const measure = () => {
      if (frame) return
      const schedule =
        typeof window.requestAnimationFrame === 'function'
          ? window.requestAnimationFrame.bind(window)
          : (callback) => window.setTimeout(callback, 16)
      frame = schedule(() => {
        frame = 0
        const rect = triggerRef.current && triggerRef.current.getBoundingClientRect()
        if (rect) setAnchor(walletPopoverAnchor(rect, window.innerWidth, window.innerHeight))
      })
    }
    const cancel = () => {
      if (!frame) return
      if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(frame)
      else window.clearTimeout(frame)
      frame = 0
    }
    measure()
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    let observer = null
    try {
      if (typeof ResizeObserver === 'function' && triggerRef.current) {
        observer = new ResizeObserver(measure)
        observer.observe(triggerRef.current)
      }
    } catch {
      observer = null
    }
    return () => {
      cancel()
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
      try {
        if (observer) observer.disconnect()
      } catch {
        /* ignore observer cleanup */
      }
    }
  }, [open])

  useEffect(() => {
    if (!open) return undefined
    const dismiss = (event) => {
      const target = event.target
      if (triggerRef.current && triggerRef.current.contains(target)) return
      if (panelRef.current && panelRef.current.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  if (!sessionId) return null

  const trigger = h(
    'button',
    {
      type: 'button',
      ref: triggerRef,
      className: 'das-wallet-dock-trigger',
      'data-das-wallet-dock': 'trigger',
      'aria-haspopup': 'dialog',
      'aria-expanded': open,
      'aria-label': summary.ariaLabel,
      title: '用量与钱包',
      onClick: () => {
        if (!open && triggerRef.current) {
          setAnchor(
            walletPopoverAnchor(
              triggerRef.current.getBoundingClientRect(),
              window.innerWidth,
              window.innerHeight,
            ),
          )
        }
        setOpen((value) => !value)
      },
    },
    h(WalletDockGlyph, { model: summary.model }),
    h(
      'span',
      { className: 'das-wallet-dock-label' },
      h('span', { className: 'das-wallet-dock-title' }, '用量与钱包'),
      h('span', { className: 'das-wallet-dock-value' }, summary.spendText),
      h('span', { className: 'das-wallet-dock-sep', 'aria-hidden': true }, '·'),
      h('span', { className: 'das-wallet-dock-balance' }, '余额 '),
      h('span', { className: 'das-wallet-dock-value' }, summary.balanceText),
    ),
  )

  const popover =
    open && anchor && ReactDOM && typeof ReactDOM.createPortal === 'function'
      ? ReactDOM.createPortal(
          h(
            'div',
            {
              ref: panelRef,
              className: 'das-wallet-popover',
              'data-das-wallet-popover': 'true',
              'data-das-theme': scheme,
              role: 'dialog',
              'aria-label': '用量与钱包',
              style: {
                left: anchor.left,
                bottom: anchor.bottom,
                width: anchor.width,
                maxHeight: anchor.maxHeight,
              },
            },
            h(SidebarBoundary, { embedded: true }, h(WalletPanel, { ctx, sessionId, account })),
          ),
          document.body,
        )
      : null

  return h(React.Fragment, null, h('span', { className: 'das-wallet-dock' }, trigger), popover)
}

function RailContent({ ctx, sessionId }) {
  const account = useAccount(ctx)
  return h(WalletPanel, { ctx, sessionId, account })
}

function RailApp({ ctx }) {
  const sessionId = useStoreValue(ctx.sidebarRight && ctx.sidebarRight.mounted)
  if (!sessionId) return null
  return h(RailContent, { ctx, sessionId })
}

function mountWalletRail(ctx) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  let ReactDOMClient
  try {
    ReactDOMClient = require('react-dom/client')
  } catch (error) {
    try {
      console.error('[dsh-apple-sidebar] react-dom/client is unavailable', error)
    } catch {
      /* ignore logging failures */
    }
    return () => {}
  }
  const ROOT_ID = 'dsh-apple-sidebar-rail-root'
  let rootElement = null
  let root = null
  let disposed = false
  let scheduled = false
  let timer = null
  let observer = null

  const ensure = () => {
    if (disposed) return
    if (rootElement && rootElement.isConnected && root) return
    const host = document.querySelector('[data-conversation-content]')
    if (!host) return
    if (!rootElement) {
      rootElement = document.createElement('div')
      rootElement.id = ROOT_ID
      rootElement.setAttribute('data-dsh-apple-sidebar-rail', '')
    }
    if (rootElement.parentNode !== host) host.appendChild(rootElement)
    if (!root) {
      root = ReactDOMClient.createRoot(rootElement)
      root.render(h(SidebarBoundary, { embedded: true }, h(RailApp, { ctx })))
    }
  }
  const run = () => {
    scheduled = false
    timer = null
    ensure()
  }
  const schedule = () => {
    if (disposed || scheduled) return
    scheduled = true
    timer = window.setTimeout(run, 120)
  }
  try {
    observer = new MutationObserver(schedule)
    observer.observe(document.documentElement, { childList: true, subtree: true })
  } catch {
    observer = null
  }
  window.addEventListener('focus', schedule)
  const poll = window.setInterval(schedule, 1000)
  schedule()
  return () => {
    disposed = true
    if (timer !== null) window.clearTimeout(timer)
    timer = null
    window.clearInterval(poll)
    window.removeEventListener('focus', schedule)
    try {
      if (observer) observer.disconnect()
    } catch {
      /* ignore observer cleanup failure */
    }
    observer = null
    const mountedRoot = root
    const element = rootElement
    root = null
    rootElement = null
    if (mountedRoot) {
      try {
        mountedRoot.unmount()
      } catch {
        /* ignore unmount failure */
      }
    }
    try {
      if (element && element.parentNode) element.parentNode.removeChild(element)
    } catch {
      /* ignore removal failure */
    }
  }
}

function Footer() {
  return h(
    'footer',
    { className: 'das-footer' },
    h('span', null, '仅在此设备上读取本会话数据'),
    h('span', { className: 'das-footer-sep', 'aria-hidden': true }, '·'),
    h('span', null, '用量按官方价估算'),
  )
}

/* -------------------------------------------------------------------------- */
/* Dashboard                                                                   */
/* -------------------------------------------------------------------------- */

function Dashboard(props) {
  const { ctx, sessionId, useSession, useProjection, useTheme } = props
  const running = Boolean(useSession((session) => Boolean(session && session.running)))
  const usage = useProjection('tokenUsage', (value) => value) || ZERO_USAGE
  const contextActivity = useProjection('contextActivity', (value) => value) || null
  const theme = useTheme((snapshot) => snapshot.active.colorScheme)
  const scheme = THEME_LABELS[theme] || 'dark'
  const windowSnapshot = useSessionWindow(ctx, sessionId)
  const activity = useMemo(() => deriveActivity(windowSnapshot, running), [windowSnapshot, running])
  const spend = useMemo(
    () => deriveSpend(contextActivity, usage, Date.now()),
    [contextActivity, usage],
  )
  const account = useAccount(ctx)
  const [clock, setClock] = useState(() => Date.now())

  useEffect(() => {
    if (!running) return undefined
    setClock(Date.now())
    const timer = window.setInterval(() => setClock(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])

  const elapsed =
    running && activity.startedAt !== null ? Math.max(0, clock - activity.startedAt) : null

  return h(
    'section',
    {
      className: 'das-root',
      'data-das-theme': scheme,
      'aria-label': 'DeepSeek 用量与钱包',
    },
    h('div', { className: 'das-glow das-glow-one', 'aria-hidden': true }),
    h('div', { className: 'das-glow das-glow-two', 'aria-hidden': true }),
    h(
      'div',
      { className: 'das-shell' },
      h(Header),
      h(SpendCard, { spend, usage }),
      h(BalanceCard, { ctx, account }),
      h(TaskCard, { running, activity, elapsed }),
      h(Footer),
    ),
  )
}

class SidebarBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { failed: false }
  }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error) {
    try {
      console.error('[dsh-apple-sidebar] panel failed to render', error)
    } catch {
      /* ignore */
    }
  }

  render() {
    if (!this.state.failed) return this.props.children
    if (this.props.embedded) {
      return h(
        'div',
        { className: 'das-embed-fatal', role: 'alert' },
        '用量与钱包暂时无法显示，请刷新页面重试。',
      )
    }
    return h(
      'section',
      { className: 'das-root', 'aria-label': 'DeepSeek 用量与钱包' },
      h(
        'div',
        { className: 'das-shell' },
        h(Header),
        h(
          'div',
          { className: 'das-card das-fatal-card' },
          h('h2', null, '这个面板暂时开小差了'),
          h('p', null, '其他侧边栏不受影响。关闭再打开本页，或刷新页面即可重试。'),
        ),
      ),
    )
  }
}

function PanelHost({ ctx }) {
  return function Panel(props) {
    return h(SidebarBoundary, null, h(Dashboard, { ...props, ctx }))
  }
}

function EmbeddedHost({ ctx }) {
  return function EmbeddedPanel(props) {
    return h(SidebarBoundary, { embedded: true }, h(EmbeddedWallet, { ...props, ctx }))
  }
}

/* -------------------------------------------------------------------------- */
/* Cordis plugin entry                                                         */
/* -------------------------------------------------------------------------- */

const ICON_GUIDE = { size: 16, strokeWidth: 1.8 }
function GuideIcon(props) {
  const size = props && Number.isFinite(Number(props.size)) ? Number(props.size) : ICON_GUIDE.size
  return h(Icon, { name: 'gauge', size, strokeWidth: ICON_GUIDE.strokeWidth })
}

function openWhenSidebarIsReady(ctx) {
  let done = false
  let disposed = false
  let off = null
  let interval = null
  let timeout = null

  const stop = () => {
    if (interval !== null) {
      window.clearInterval(interval)
      interval = null
    }
    if (timeout !== null) {
      window.clearTimeout(timeout)
      timeout = null
    }
    if (off !== null) {
      try {
        if (typeof off === 'function') off()
        else if (typeof off.dispose === 'function') off.dispose()
      } catch {
        /* ignore */
      }
      off = null
    }
  }

  const attempt = () => {
    if (done || disposed) return
    let mountedSession = null
    try {
      mountedSession = ctx.sidebarRight.mounted.getSnapshot()
    } catch {
      return
    }
    if (!mountedSession) return
    try {
      const result = ctx.sidebarRight.openTab(TAB_KIND)
      if (result && typeof result.then === 'function') {
        result.then(
          () => {
            done = true
            stop()
          },
          () => {},
        )
      } else {
        done = true
        stop()
      }
    } catch {
      /* The tabs unit may still be registering; retry on the next tick. */
    }
  }

  try {
    if (ctx.sidebarRight && ctx.sidebarRight.mounted && typeof ctx.sidebarRight.mounted.subscribe === 'function') {
      off = ctx.sidebarRight.mounted.subscribe(attempt)
    }
  } catch {
    off = null
  }
  attempt()
  interval = window.setInterval(attempt, 800)
  timeout = window.setTimeout(stop, 15_000)
  return () => {
    disposed = true
    stop()
  }
}

function watchTaskRuns(ctx, options = {}) {
  const retryDelayMs =
    options && Number.isFinite(options.retryDelayMs) ? Math.max(1, options.retryDelayMs) : 200
  const maxRetries =
    options && Number.isFinite(options.maxRetries) ? Math.max(0, Math.floor(options.maxRetries)) : 30
  const reveal =
    options && typeof options.reveal === 'function' ? options.reveal : revealNativeSessionPanel

  let disposed = false
  let mountedSession = null
  let wasRunning = false
  let retryTimer = null
  let retriesLeft = 0
  let offMounted = null
  let offList = null

  const readMountedSession = () => {
    try {
      return ctx.sidebarRight.mounted.getSnapshot() || null
    } catch {
      return null
    }
  }

  const readRunning = (sessionId) => {
    try {
      const list = ctx.sessions.list.getSnapshot()
      const row = list && list.byId ? list.byId[sessionId] : null
      if (row && typeof row.running === 'boolean') return row.running
    } catch {
      /* fall through to the retained Session snapshot */
    }
    try {
      const binding = ctx.sessions.binding(sessionId)
      const snapshot = binding && binding.session ? binding.session.getSnapshot() : null
      if (snapshot && typeof snapshot.running === 'boolean') return snapshot.running
    } catch {
      /* the Session binding may not exist yet */
    }
    return false
  }

  const clearRetry = () => {
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer)
      retryTimer = null
    }
  }

  const scheduleRetry = () => {
    if (disposed || retryTimer !== null || retriesLeft <= 0) return
    retriesLeft -= 1
    retryTimer = window.setTimeout(() => {
      retryTimer = null
      attemptReveal()
    }, retryDelayMs)
  }

  const attemptReveal = () => {
    if (disposed || !mountedSession || !wasRunning) return
    if (readMountedSession() !== mountedSession) return
    let revealed = false
    try {
      revealed = Boolean(reveal())
    } catch {
      revealed = false
    }
    if (revealed) {
      retriesLeft = 0
      clearRetry()
    } else {
      /* The DOM can lag behind the Session store for a render; retry briefly. */
      scheduleRetry()
    }
  }

  const evaluate = () => {
    if (disposed) return
    const nextSession = readMountedSession()
    if (nextSession !== mountedSession) {
      mountedSession = nextSession
      wasRunning = false
      retriesLeft = 0
      clearRetry()
    }
    if (!mountedSession) {
      wasRunning = false
      return
    }
    const running = readRunning(mountedSession)
    if (!running) {
      wasRunning = false
      retriesLeft = 0
      clearRetry()
      return
    }
    if (wasRunning) return
    wasRunning = true
    retriesLeft = maxRetries
    attemptReveal()
  }

  try {
    const mounted = ctx.sidebarRight && ctx.sidebarRight.mounted
    if (mounted && typeof mounted.subscribe === 'function') offMounted = mounted.subscribe(evaluate)
  } catch {
    offMounted = null
  }
  try {
    const list = ctx.sessions && ctx.sessions.list
    if (list && typeof list.subscribe === 'function') offList = list.subscribe(evaluate)
  } catch {
    offList = null
  }
  evaluate()

  return () => {
    disposed = true
    clearRetry()
    try {
      if (typeof offMounted === 'function') offMounted()
    } catch {
      /* ignore cleanup failures */
    }
    try {
      if (typeof offList === 'function') offList()
    } catch {
      /* ignore cleanup failures */
    }
    offMounted = null
    offList = null
  }
}

/*
 * The native session panel owns its open state in React. Its toggle exposes
 * the state as aria-expanded and the panel only accepts a real click, so on a
 * task start we click that same public control instead of trying to poke an
 * internal store. If another view is active the control is aria-disabled and
 * this function simply leaves it alone.
 */
function revealNativeSessionPanel(root) {
  const scope = root || (typeof document === 'undefined' ? null : document)
  if (!scope || typeof scope.querySelectorAll !== 'function') return false
  let candidates
  try {
    candidates = Array.from(scope.querySelectorAll(SESSION_PANEL_TOGGLE_SELECTOR))
  } catch {
    return false
  }
  const available = candidates.filter((button) => {
    if (!button || typeof button.getAttribute !== 'function') return false
    if (button.getAttribute('aria-disabled') === 'true') return false
    if (typeof button.getBoundingClientRect === 'function') {
      const rect = button.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return false
    }
    return true
  })
  if (available.length === 0) return false
  if (available.some((button) => button.getAttribute('aria-expanded') === 'true')) return true
  const target = available[0]
  if (typeof target.click !== 'function') return false
  try {
    target.click()
    return true
  } catch {
    return false
  }
}

/*
 * v0.1.1 stored its tab as `apple-sidebar` in the right-hand dock. Those tab
 * records survive upgrades, so keep a registry entry around to let old
 * sessions boot, then retire the old tab as soon as its session is mounted.
 */
function retireLegacySidebarTab(ctx) {
  let active = null
  try {
    active = ctx.sidebarRight.active()
  } catch {
    return false
  }
  if (!active || active.kind !== TAB_KIND) return false
  try {
    ctx.sidebarRight.close(active.id)
  } catch {
    return false
  }
  try {
    if (ctx.sidebarRight.isExpanded()) ctx.sidebarRight.toggleExpanded()
  } catch {
    /* the tab is gone; collapsing is only tidying up the old dock */
  }
  return true
}

function retireLegacySidebarTabs(ctx) {
  let disposed = false
  let timer = null
  let tries = 0
  let off = null
  const attempt = () => {
    if (disposed) return
    if (retireLegacySidebarTab(ctx)) {
      tries = 0
    } else if (tries < 8) {
      tries += 1
      timer = window.setTimeout(attempt, 150)
    }
  }
  const schedule = () => {
    if (disposed) return
    tries = 0
    if (timer !== null) window.clearTimeout(timer)
    timer = window.setTimeout(attempt, 0)
  }
  try {
    const mounted = ctx.sidebarRight && ctx.sidebarRight.mounted
    if (mounted && typeof mounted.subscribe === 'function') off = mounted.subscribe(schedule)
  } catch {
    off = null
  }
  attempt()
  return () => {
    disposed = true
    if (timer !== null) window.clearTimeout(timer)
    timer = null
    try {
      if (typeof off === 'function') off()
    } catch {
      /* ignore cleanup failures */
    }
  }
}

function LegacySidebarBody() {
  return null
}

function ensureStyles() {
  const existing = document.getElementById(STYLE_ID)
  if (existing) {
    existing.textContent = stylesheet
    return () => {
      if (existing.parentNode) existing.parentNode.removeChild(existing)
    }
  }
  const element = document.createElement('style')
  element.id = STYLE_ID
  element.textContent = stylesheet
  document.head.appendChild(element)
  return () => {
    if (element.parentNode) element.parentNode.removeChild(element)
  }
}

function apply(ctx) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return

  ctx.effect(() => ensureStyles(), `${NAME}: styles`)

  /*
   * Migration bridge for v0.1.1: its sidebar tab is gone from the product
   * surface, but saved sessions may still name it. Keep rendering safe while
   * the controller retires the tab from each session as it mounts.
   */
  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: TAB_KIND,
        kind: TAB_KIND,
        title: () => '用量与钱包',
        priority: 80,
      }),
    `${NAME}: legacy sidebar tab registration`,
  )
  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.right.pane.tab', () =>
        ctx.slots.register(
          {
            name: 'sidebar.right.pane.tab',
            key: TAB_KIND,
          },
          LegacySidebarBody,
        ),
      ),
    `${NAME}: legacy sidebar tab body`,
  )
  ctx.effect(() => retireLegacySidebarTabs(ctx), `${NAME}: retire legacy sidebar tabs`)

  ctx.effect(
    () =>
      ctx.slots.inject('conversation.composer.dock', () =>
        ctx.slots.register(
          {
            name: 'conversation.composer.dock',
            id: 'apple-wallet',
            order: 2,
            label: '用量与钱包',
          },
          (props) => h(WalletDock, { ctx, sessionId: props && props.sessionId }),
        ),
      ),
    `${NAME}: composer wallet dock`,
  )
}

const inject = [
  'slots',
  'sidebarRightTabs',
  'sidebarRight',
  'sessions',
  'remote',
  'remote.account',
  'accountUi',
  'theme',
  'locale',
]

exports.name = NAME
exports.apply = apply
exports.inject = inject
/* Test seam: the browser loader returns only exports, tests may opt in. */
if (typeof globalThis !== 'undefined' && globalThis.__DSH_APPLE_SIDEBAR_TEST__) {
  exports.internals = {
    deriveSpend,
    deriveActivity,
    classifyBalance,
    formatWallet,
    primaryWalletOf,
    splitWalletMoney,
    walletShareModel,
    formatDuration,
    watchTaskRuns,
    revealNativeSessionPanel,
    walletDockSummary,
    walletPopoverAnchor,
    shouldOpenWallet,
    retireLegacySidebarTab,
    retireLegacySidebarTabs,
    RATES,
  }
}
