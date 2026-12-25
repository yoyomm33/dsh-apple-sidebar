# dsh-apple-sidebar

一个嵌入 DeepSeek Harness **原生会话面板（Session Panel）** 的 Apple 风格实时账本：紧接在「环境」之下，直接看到**本会话花了多少钱、用了多少 Token、账户还剩多少钱、现在在跑什么任务**，并可一键前往官方充值页。

**当前对话每次开始跑任务时，插件会自动展开原生会话面板，把「用量与钱包」带到你眼前。**

## 它在哪里

- 对话页右上角打开**原生会话面板**即可看到它，位置在「环境」区下面。
- 它不是浮层，也不再占用右侧工具栏的标签页；宽度随原生会话面板自动收缩，窄面板里会切换成紧凑的两列余额布局。
- 面板从上到下的顺序由原生插槽 `conversation.session.panel.section` 的 `order` 控制：环境 → **用量与钱包**（本插件，`order: 1`）→ 上下文及其他区块。
- 原来的右侧「用量与钱包」大侧栏已由本内嵌形态取代。v0.1.1 留在旧会话里的 `apple-sidebar` 右侧栏标签，会在页面加载后由兼容桥自动退出，避免旧会话打不开。

## 面板内容

| 区块 | 展示内容 | 数据来源与刷新 |
| --- | --- | --- |
| **本会话已花费** | 按官方公开单价估算的金额（`¥`）、总 Token、请求次数、实时状态与估算说明 | DSH 会话持久化的 `contextActivity` 分时成本桶、`tokenUsage` 投影；每次模型回复/工具步骤后自动更新 |
| **账户余额** | 可用余额（多种币种钱包以 `·` 分隔）、赠送余额、上次更新时间；右侧是蓝色「充值余额」胶囊按钮 | `remote.account.getBalance` 返回的当前登录账户钱包；进入面板即拉取，每 30 秒轮询，窗口重新聚焦/可见时刷新，也可点右上角刷新按钮；充值链接取自 `accountUi.getSnapshot().view.links.topUpUrl` |
| **在做什么** | 当前会话状态（运行中/已结束）、最近一条真人指令、本轮用时、当前阶段（思考中、正在使用某工具、正在等待回复…）以及工具调用摘要 | `sessions.retain(...).eventSource` 实时事件窗口、`useSession(s => s.running)` |

设计上延续 Apple 式的层级与材质：系统字体栈（SF Pro / 苹方 / 微软雅黑 UI）、石墨玻璃卡片、系统蓝渐变主按钮、大号等宽数字、细线分隔和低对比度说明文字。内嵌版沿用 `useTheme` 自动跟随 DSH 的浅色/深色主题，并支持 `prefers-reduced-motion`。

## 每次跑任务时自动弹出

1. 插件监听 DSH 的 `sessions.list` 与 `sidebarRight.mounted`，只看**当前打开对话**的运行状态。
2. 当前对话出现 `空闲/已结束 → 运行中` 边沿时，插件会点击原生会话面板自己的开关 `[data-session-panel-toggle]`，把面板展开。它不会改动面板内部状态机，也不依赖私有接口。
3. 如果切换到一个已经在运行任务的会话，面板同样自动展开；后台其它会话开始任务时不会切走你当前页面。
4. 同一轮任务中你手动把会话面板收起后，本轮不会反复抢回；这一轮结束、下一次任务开始时再自动弹出。
5. 在「上下文」「编队」等非对话视图，原生会话面板开关本身不可用，插件会跳过；回到对话后再接管。

> 自动弹出逻辑在 `src/client.js` 的 `watchTaskRuns` / `revealNativeSessionPanel`，有对应的纯逻辑检查。它替代了 v0.1.1 的 `sidebarRight.openTab('apple-sidebar')` 行为。

## 快速上手

1. 在 DSH 的本地插件安装入口安装本项目（或发布后的包），重新加载页面。
2. 打开一个对话：原生会话面板里「环境」下面就是「用量与钱包」。如果当前对话正在跑任务，插件会自动把面板展开。
3. 想手动收起可点右上角的面板开关；当前这轮不会再被强制展开。

### 修改后重新构建

```powershell
node scripts/build.mjs
node tests/internals.test.mjs
```

`lib/client.js` 是构建产物；修改 `src/client.js` 或 `src/styles.css` 后重新运行构建，刷新 DSH 页面即可。`scripts/build.mjs` 会把 `src/styles.css` 内联进客户端 bundle。插件没有运行时依赖，不需要单独启动服务。检查脚本复用本机 DSH profile 自带的 React，默认在 `~/.dsh/profiles/tauri` 查找，也可用环境变量 `DSH_PROFILE_DIR` 指定 profile 目录。

## 计算口径

### 已花费

- **优先读取 DSH 的 `contextActivity` 投影**：DSH 已按天、provider、model 以及 `off`（非高峰）/`peak`（高峰）归档了 `uncached`、`cacheRead`、`cacheWrite`、`output` 四个精确 Token 桶。插件只负责按各桶公开单价求和：

  `cost = Σ (uncached × 未命中单价 + cacheRead × 命中单价 + cacheWrite × 缓存写入单价 + output × 输出单价) / 1,000,000`

- 当前内置单价（人民币元 / 百万 Token，更新于 2026-12-20）：

  | 模型 ID | 时段 | 输入（未命中） | 输入（命中） | 输出 |
  | --- | --- | ---: | ---: | ---: |
  | `deepseek-flash` | 非高峰 | ¥1.00 | ¥0.02 | ¥4.00 |
  | `deepseek-flash` | 高峰 | ¥2.00 | ¥0.04 | ¥8.00 |
  | `deepseek-pro` | 非高峰 | ¥2.00 | ¥0.04 | ¥8.00 |
  | `deepseek-pro` | 高峰 | ¥4.00 | ¥0.08 | ¥16.00 |

  DeepSeek 的自动缓存不单独收取缓存写入费；遇到未知模型或未提供价格的数据时不会伪造金额，顶部估算说明会提示部分用量未计价。价格常量集中在 [src/client.js](src/client.js) 的 `RATES`。

- **回退路径**：若 `contextActivity` 暂不可用，会用 `tokenUsage` 的四个累计桶，在请求时刻按北京时间的工作日高峰规则（09:00–12:00、14:00–18:00）套用 `deepseek-flash` 非高峰/高峰单价。该回退不处理法定节假日特例；只要 `contextActivity` 可用，就以 DSH 已归类的时段桶为准。
- **这是估算，不是账单**：展示的是 provider 上报 Token × 公开价，未考虑优惠券、赠金抵扣或平台折扣；最终以 DeepSeek 官方账单为准。界面始终标注「估算」与「实际以账单为准」。

### 总 Token 与请求次数

- **总 Token** = `uncachedInputTokens + cacheReadTokens + cacheWriteTokens + outputTokens`，四个桶互斥，不重复累计。
- **请求次数** 取自 `contextActivity.totals.requests`（当前会话内已上报的模型请求数）。

### 余额

- 主金额只展示可用钱包 `value`，赠金钱包 `bonusWallets` 单独以一枚小胶囊显示，不混入主金额。
- 手动刷新会显示旋转图标与「正在刷新…」，完成后更新「更新于 HH:mm」。自动轮询使用静默刷新，不打断输入。
- 「充值余额」是普通外链，点击后在新窗口打开官方充值页，**实际支付动作完全在 DeepSeek 官方页面完成**，本插件不接收、不保存任何支付信息或 API Key。

### 当前任务

- 显示当前打开对话的运行状态，不聚合其它会话。
- 状态优先级：运行中且有待返回工具 → 「正在使用 `<tool>`」；运行中且正在流式生成 → 「正在思考」；已结束 → 「已结束」；其它运行中的情况 → 「正在处理」。最近一条真人指令作为任务标题，系统注入的上下文/技能消息不会被误当作任务。

## 兼容性与验证

- 适用环境：本机 DSH Tauri 版（当前 DSH Web GUI `http://127.0.0.1:3080`，profile `tauri`）。依赖当前 DSH 已有的 `contextActivity`、`tokenUsage`、`accountUi`、`sidebarRight`、`remote.account.getBalance`、原生会话面板开关 DOM 属性 `data-session-panel-toggle` 以及插槽 `conversation.session.panel.section`；跨大版本升级后若契约变化，需要同步调整。
- **自动检查**：`pnpm run build && pnpm run check`，14 项全部通过（分时成本桶、模型/回退/缓存计价、钱包格式、余额分类、活动状态机、真人指令过滤、时长格式、任务开始监听与重试、原生面板开关识别、旧右侧栏标签自动关闭等）。
- **v0.2.0 真实 DSH 窗口验证**：
  - 刷新页面后，运行中的会话自动展开原生会话面板；「环境」下方直接出现「用量与钱包」，并保留原生「上下文」等区块在其后；
  - 内嵌版金额、总 Token、请求次数、余额、账户更新时间、当前任务和工具摘要均来自实时数据；
  - 长会话大数字在修正列宽后能完整显示，不再被省略号截断；
  - 旧版右侧栏被自动关闭，没有遗留标签或额外的大侧栏；
  - 关闭原生会话面板后，同一轮任务不会被反复抢回；下一轮任务开始、刷新或切到已运行的会话会自动再展开（由 `watchTaskRuns` 的逻辑检查覆盖）；
- **v0.1.x 已验证并沿用**：深浅主题、手动刷新/自动同步、官方充值跳转、分时计价与任务状态机。

## 开发与文件

```text
dsh-apple-sidebar/
├─ src/client.js             # 组件、数据钩子、价格计算、插槽注册、任务监听
├─ src/styles.css            # Apple 风玻璃材质、内嵌版紧凑排版、浅深主题
├─ scripts/build.mjs         # 零依赖单文件构建（注入 CSS、包装模块加载器）
├─ lib/client.js             # 构建产物（被当前 DSH 加载）
├─ lib/index.js              # host 侧空壳，仅让 bundle 可被 Cordis 识别
├─ cordis.patch.yml          # 注册 dsh-apple-sidebar bundle
└─ tests/internals.test.mjs  # 纯逻辑测试
```

- 客户端 `inject`: `slots`、`sidebarRightTabs`（仅旧标签迁移桥）、`sidebarRight`、`sessions`、`remote`、`remote.account`、`accountUi`、`theme`、`locale`。
- **会话面板插槽**：`conversation.session.panel.section`，id = `dsh-apple-sidebar`，`order: 1`，label「用量与钱包」。它复用原生面板的标题、分隔、滚动与收起，不再绘制重复的外层卡片。
- **旧右侧栏迁移桥**：保留 `apple-sidebar` 的 `sidebarRightTabs` 注册空壳，仅用于让 v0.1.1 写进 localStorage 的旧会话正常启动；挂载后自动关闭旧标签并收起旧右侧栏。`retireLegacySidebarTab` / `retireLegacySidebarTabs` 有测试覆盖。
- 主题由 `useTheme(s => s.active.colorScheme)` 驱动，根元素写入 `data-das-theme="light|dark"`；颜色全部来自 `--das-*` 变量，不依赖其它插件。
- 样式根为 `.das-root.das-embed`；总 Token/请求次数使用 `1.45fr : 1fr` 的列宽，避免大数字截断。

## 已知边界

- 这是基于 DSH provider usage 与公开价的**会话级估算器**，不是 DeepSeek 官方对账单；余额来自当前账户接口，充值成功回到 DSH 后通常需等下一次聚焦/轮询/手动刷新才更新。
- 「自动弹出」只针对当前屏幕上的对话；它点击的是原生面板开关，因此只在原生会话面板支持显示的「对话」等视图生效，在非对话视图会安静跳过。
- 原生会话面板为悬浮/停靠两种形态，由 DSH 根据窗口宽度决定；内嵌钱包会跟随这个状态，不独立控制。
- 旧版右侧栏大样式已不再启用；如果曾在旧会话中打开过它，加载时会被兼容桥静默关闭一次，这是正常的迁移行为。
- 修改或停用插件：在 DSH 插件管理中禁用 `dsh-apple-sidebar` 即可移除内嵌区块并停止任务开始时的自动展开；重新启用后刷新页面。

## License

[MIT](LICENSE)
