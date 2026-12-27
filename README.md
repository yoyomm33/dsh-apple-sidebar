# dsh-apple-sidebar

一个嵌在 DeepSeek Harness **对话输入区底部状态栏**的 Apple 风实时账本：在「上下文已用」和「缓存命中」旁边直接看花费、余额和当前任务；每次新一轮任务开始时自动展开。

> **v0.4.0** · 双环钱包从右侧聊天旁栏迁移到对话底部状态栏（`conversation.composer.dock`），点击摘要即可展开完整仪表浮层。

## 它在哪里

- **对话底部状态栏**：在「缓存命中」之后、「上下文已用」之前。默认收起为一粒胶囊：

  `◎ 用量与钱包 ¥18.83 · 余额 ¥59.87`

  图标是一枚微缩双环：暖色弧 = 本会话花费，冷色弧 = 账户余额。
- **点击胶囊**，在胶囊上方打开完整的 360px 双环仪表浮层；不挤压聊天正文、输入框，也不需要占用右侧工具栏。
- **自动展开**：进入一个正在运行的会话、刷新页面，或同一会话开始新一轮任务（`running` 从 `false` 变为 `true`）时自动展开一次；点胶囊、按 Esc、点浮层外部可手动收起，同一轮内不会再次自动弹开。
- 状态栏空间不足或窗口更窄时，浮层宽度在 180–360px 之间自适应，高度限制在视口内；内容超出时由浮层内部滚动。
- 已移除 v0.3.0 的右侧聊天旁栏和 v0.2.0 的原生会话面板内嵌卡片，不再碰原生 Session Panel 或向聊天正文预留空间。

![真实 DSH 窗口：底部钱包胶囊与自动展开的双环仪表](docs/screenshots/chat-dock-window.png)

![双环仪表近景](docs/screenshots/chat-dock-closeup.png)

## 界面（方案 B · 双环主视觉 × 信息分层）

| 区块 | 展示内容 | 数据来源与刷新 |
| --- | --- | --- |
| **双环** | 左环：本会话花费（暖琥珀），环心是 `¥` 金额 + 占合计百分比；右环：当前余额（薄荷绿→青蓝），同样有金额 + 占合计百分比 | 花费取 `contextActivity` 的分时成本桶，余额取 `remote.account.getBalance` 的付费钱包 |
| **明细账本** | 总 Tokens、请求次数、自动同步状态、上次更新时间与刷新按钮、轻量描边「充值余额」按钮、估价说明 | `contextActivity` / `tokenUsage` 投影 + 账户余额；余额 30 秒轮询，窗口聚焦/恢复可见时刷新，也可手动刷新 |
| **在做什么** | 运行中/已结束、本轮用时、最近一条真人指令、当前阶段（思考中、正在使用某工具等）及工具/命令摘要 | 当前会话的 `sessions.retain(...).eventSource` 实时事件窗口与 `sessions.list` 状态 |

- 两枚圆环占据主视觉，金额放在环心；所有信息一项不删，按「标签—数值」对齐收进两行明细。
- 「充值余额」是轻量描边按钮，保留蓝色识别；点击在新窗口打开当前账户的 `view.links.topUpUrl`（DeepSeek 官方充值页）。
- 配色沿用 Apple 风的石墨玻璃与留白：暖色只给花费、冷色只给余额，金额与标签保持白色；主题通过 `ctx.theme.getTheme()` 读取并监听 `theme/change`，支持浅色/深色。

## 环长口径

- **花费环 = 本会话花费 ÷（本会话花费 + 当前余额）**；余额环为互补。
  - 示例：`18.09 ÷（18.09 + 72.51）≈ 20%`，余额环 `80%`。
  - **不是预算、额度或充值门槛**：这只是两者之间的相对结构；没有数据时两环都回到空环。若以后改用「月预算 / 充值总额作满圈」，只需换数据口径。
- 百分比按整数四舍五入，余额环 = `100 - 花费百分比`，保证两环合计始终 100%。
- 仅使用**付费钱包** `wallets` 的主余额；赠送余额 `bonusWallets` 不混入环心金额和占比。多币种钱包沿用原来的 `·` 拼接显示；非 CNY 钱包仍按其币种符号展示。

## 计算口径

### 已花费

- 优先读取 DSH 的 `contextActivity` 投影：DSH 已按天、provider、model 与 `off`（非高峰）/`peak`（高峰）归档 `uncached` / `cacheRead` / `cacheWrite` / `output` 四个 Token 桶。插件只按公开单价求和：

  `cost = Σ (uncached × 未命中单价 + cacheRead × 命中单价 + cacheWrite × 缓存写入单价 + output × 输出单价) / 1,000,000`

- 当前内置单价（人民币元 / 百万 Token，更新于 2026-12-20）：

  | 模型 ID | 时段 | 输入（未命中） | 输入（命中） | 输出 |
  | --- | --- | ---: | ---: | ---: |
  | `deepseek-flash` | 非高峰 | ¥1.00 | ¥0.02 | ¥4.00 |
  | `deepseek-flash` | 高峰 | ¥2.00 | ¥0.04 | ¥8.00 |
  | `deepseek-pro` | 非高峰 | ¥2.00 | ¥0.04 | ¥8.00 |
  | `deepseek-pro` | 高峰 | ¥4.00 | ¥0.08 | ¥16.00 |

  > 上表用于说明现行估算范围；实际常量以 `src/client.js` 的 `RATES` 为准，并随官方价格调整。

- 回退路径：`contextActivity` 暂不可用但已有 `tokenUsage` 时，按当前北京时间的工作日高峰规则套用 `deepseek-flash` 非高峰/高峰单价；回退不处理法定节假日特例。
- **这是估算，不是账单**：它是 provider 上报 Token × 公开价，不含优惠券/赠金抵扣/平台折扣，最终以 DeepSeek 官方账单为准。界面始终标注「估算」与「按公开价估算 · 以账单为准」。

### 总 Token、请求次数与余额

- **总 Token** = `uncachedInputTokens + cacheReadTokens + cacheWriteTokens + outputTokens`（四个桶互斥）。
- **请求次数** 取 `contextActivity.totals.requests`。
- 余额来自当前登录账户的 `remote.account.getBalance`；手动刷新时刷新图标旋转，完成后更新「更新于 HH:mm」。自动轮询静默进行，不打断输入。
- 本插件不接收、不保存支付信息或 API Key。

### 当前任务

- 只显示当前打开的对话，不聚合其它会话。状态优先级：运行中且有待返回工具 → 「正在使用 `<tool>`」；运行中且正在流式生成 → 「正在思考」；已结束 → 「已结束」；其它运行中 → 「正在处理」。
- 最近一条真人指令作为任务标题；系统注入的上下文/技能消息不会被误当作任务。

## 快速上手

1. 在 DSH 的本地插件入口安装本项目（或发布后的包），重新加载页面。
2. 打开一个对话，底部状态栏「缓存命中」后、上下文百分比前就是「用量与钱包」胶囊；点击打开完整仪表。
3. 开始新任务时会自动展开；想暂时收起，点一下别处或按 Esc 即可。想彻底关闭，在 DSH 插件管理中禁用 `dsh-apple-sidebar`。

### 修改后重新构建

```powershell
node scripts/build.mjs
node --check lib/client.js
node tests/internals.test.mjs
```

`lib/client.js` 是构建产物；修改 `src/client.js` 或 `src/styles.css` 后重新运行构建，刷新 DSH 页面即可。`scripts/build.mjs` 会把 `src/styles.css` 内联进客户端 bundle。插件没有新的运行时依赖；测试复用本机 DSH profile 自带的 React，默认在 `~/.dsh/profiles/tauri` 查找，也可用环境变量 `DSH_PROFILE_DIR` 指定。

## 兼容性与验证

- 适用环境：本机 DSH Tauri 版（0.3.0-rc.4 系列，Web GUI `http://127.0.0.1:3080` 左右，profile `tauri`）。目标契约：`conversation.composer.dock` 插槽、`contextActivity`、`tokenUsage`、`accountUi`、`remote.account.getBalance`、`sessions.list`、`sessions.retain(...).eventSource`。跨大版本升级后若这些契约变化，需要同步调整。
- **v0.4.0 真实 DSH 窗口验证**（Windows，1596–1708px 截图视口）：
  - 刷新后底部状态栏显示 `缓存命中 99% → 用量与钱包 ¥18.92 · 余额 ¥59.82 → 上下文 37%`；胶囊紧跟缓存命中、位于上下文已用之前，三者不换行；
  - 正在运行的任务在页面刷新后自动展开 360px 玻璃浮层，显示实时双环（¥18.92 / ¥59.82）、总 Tokens 318,894,115、请求 1,392、更新时间 22:55、任务「正在使用 cua_run_code」；
  - 浮层在胶囊上方、完整落在视口内；数据随步骤继续增长，余额自动更新。
- **交互验证（真实 DSH DOM + Playwright）**：测量胶囊位于上下文百分比之前（x=788→1000，上下文按钮 x=1012→1071）；点击胶囊展开/收起、Esc 关闭、点外部关闭均通过；重新打开正常；没有页面错误。
- **自动化检查**：`pnpm run check`（或 `node tests/internals.test.mjs`）15 项全部通过：分时成本桶/模型/缓存计价、钱包格式与余额分类、任务活动状态机、真人指令过滤、时长格式、双环占比（含空/加载/零值/赠金隔离）、旧右侧栏标签迁移清理、底部摘要、自动展开的 `false → true` 边界、浮层锚点与视口钳制。
- **保留自 v0.1–v0.3 的验证**：深浅主题、手动刷新/30 秒自动同步、官方充值跳转、分时估算与任务状态机；旧右侧栏标签在启动时静默关闭。

## 开发与文件

```text
dsh-apple-sidebar/
├─ src/client.js             # 双环浮层、底部 Dock 胶囊、数据钩子、价格计算、旧标签迁移
├─ src/styles.css            # Apple 风深色玻璃、双环与明细、底部胶囊与浮层样式
├─ scripts/build.mjs         # 零依赖单文件构建（注入 CSS、包装模块加载器）
├─ lib/client.js             # 构建产物（被当前 DSH 加载）
├─ lib/index.js              # host 侧空壳，仅让 bundle 被 Cordis 识别
├─ cordis.patch.yml          # 注册 dsh-apple-sidebar bundle
├─ tests/internals.test.mjs  # 纯逻辑测试（15 项）
└─ docs/screenshots/         # 历史版本与 v0.4 底部钱包验证图
```

- 客户端 `inject`: `slots`、`sidebarRightTabs`（仅旧标签迁移桥）、`sidebarRight`、`sessions`、`remote`、`remote.account`、`accountUi`、`theme`、`locale`。
- **底部 Dock**：`apply(ctx)` 通过 `ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({ id: 'apple-wallet', order: 2, label: '用量与钱包' }, ...))` 注册触发器；DSH `InputBar` 以 `order 0 → 1 → 2` 渲染活动、用量胶丸、钱包胶囊，然后渲染它自己的上下文环形按钮。
- **浮层**：`WalletDock` 把 `WalletPanel` 用 `createPortal` 挂到 `document.body` 的固定定位层（`z-index: 1150`）；`walletPopoverAnchor(rect, viewportWidth, viewportHeight)` 根据胶囊位置算出浮层锚点并限制在视口内。用 `useAccount`、`sessions.binding(id).session.projections.faceOf('tokenUsage' | 'contextActivity')`、`sessions.retain(...).eventSource` 等既有订阅源获取实时数据。
- **自动展开**：`shouldOpenWallet(previous, nextSessionId, running)` 只在新会话进入运行态、或同一会话 `running: false → true` 时返回 `true`；同轮手动关闭后保留关闭状态。`WalletDock` 内用 `window.setInterval` 每秒刷新本轮用时，组件卸载时清理全部订阅、计时器与 portal。
- **旧右侧栏迁移桥**：保留 `apple-sidebar` 的 `sidebarRightTabs` 注册空壳，仅用于让 v0.1.1 写进 localStorage 的旧会话正常启动；挂载后自动关闭旧标签并收起旧右侧栏。`retireLegacySidebarTab` / `retireLegacySidebarTabs` 有测试覆盖。

## 已知边界

- 这是基于 DSH provider usage 与公开价的**会话级估算器**，不是 DeepSeek 官方对账单；余额来自当前账户接口，充值成功回到 DSH 后通常需等下一次聚焦/轮询/手动刷新才更新。
- 触发器属于 `conversation.composer.dock`；如果 DSH 某天不再渲染该插槽（或第三方输入框替换了原生底部栏），胶囊也会随之消失。
- 自动展开是客户端 `running` 状态驱动，只在会话正在运行、或从非运行切入运行时出现；若后台运行状态没有同步到当前会话的 `sessions.list`，就不会自动弹。
- 修改或停用插件：在 DSH 插件管理中禁用 `dsh-apple-sidebar` 即可移除底部胶囊与浮层及资料读取；重新启用后刷新页面。

## License

[MIT](LICENSE)
