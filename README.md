# dsh-apple-sidebar

一个挂在 DeepSeek Harness **对话旁边**的 Apple 风实时账本：在聊天右侧直接看到**本会话花了多少钱、用了多少 Token、账户还剩多少钱、现在在跑什么任务**，并可一键前往官方充值页。

## 它在哪里

- **v0.3.0 起，它是 ChatGPT 式的对话旁栏**：直接挂载到当前对话内容区域的右侧，与对话并排常驻，不再需要打开右侧工具栏或原生 Session Panel。
- 打开任意对话就会显示，账号数据、费用数据和当前任务都自动跟随当前会话；新对话首页同样保留旁栏（花费归零、任务卡提示「还没有进行中的任务」），发出第一条消息后立即切换到该会话的数据。
- 窗口够宽时旁栏为 360px，并给聊天正文留出对应的右侧空间，消息、输入框不会被盖住；窗口变窄时宽度在 250–360px 之间自适应，内容过高时只有旁栏内部滚动。它直接浮在对话区内，不依赖右侧工具栏是否打开。
- v0.2.0 的「**环境 → 用量与钱包**」内嵌区块已移除；v0.1.1 写进旧会话的 `apple-sidebar` 右侧标签仍由兼容桥自动关闭。

## 界面（方案 B · 双环主视觉 × 信息分层）

| 区块 | 展示内容 | 数据来源与刷新 |
| --- | --- | --- |
| **双环** | 左环：本会话花费（暖琥珀），环心是 `¥` 金额 + 占合计百分比；右环：当前余额（薄荷绿→青蓝），同样有金额 + 占合计百分比 | 花费取 `contextActivity` 的分时成本桶，余额取 `remote.account.getBalance` 的付费钱包 |
| **明细账本** | 总 Tokens、请求次数、自动同步状态、上次更新时间与刷新按钮、轻量描边「充值余额」按钮、估价说明 | `contextActivity` / `tokenUsage` 投影 + 账户余额；余额 30 秒轮询，窗口聚焦/恢复可见时刷新，也可手动刷新 |
| **在做什么** | 运行中/已结束、本轮用时、最近一条真人指令、当前阶段（思考中、正在使用某工具等）及工具/命令摘要 | 当前会话的 `sessions.retain(...).eventSource` 实时事件窗口与 `sessions.list` 状态 |

- 设计沿用原方案 B：两枚圆环占据主视觉，原来的「大金额 + 大卡片」合并成一块更紧凑的仪表卡；所有信息一项不删，只是按「标签—数值」对齐收进两行明细。
- 「充值余额」从 v0.1 的整块高亮蓝底按钮退回轻量描边按钮，但保留蓝色识别，仍是卡片里唯一的主操作。
- 配色沿用 Apple 风的石墨玻璃与留白：暖色只给花费、冷色只给余额，金额与标签保持白色；主题通过 `ctx.theme.getTheme()` 读取，并监听 `theme/change`，支持浅色/深色。

## 环长口径

- **花费环 = 本会话花费 ÷（本会话花费 + 当前余额）**；余额环为互补。
  - 设计示例：`18.09 ÷（18.09 + 72.51）≈ 20%`，余额环 `80%`。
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
- 「充值余额」是外链，点击后在新窗口打开 `accountUi.getSnapshot().view.links.topUpUrl` 指向的 DeepSeek 官方充值页；本插件不接收、不保存支付信息或 API Key。

### 当前任务

- 只显示当前打开的对话，不聚合其它会话。状态优先级：运行中且有待返回工具 → 「正在使用 `<tool>`」；运行中且正在流式生成 → 「正在思考」；已结束 → 「已结束」；其它运行中 → 「正在处理」。
- 最近一条真人指令作为任务标题；系统注入的上下文/技能消息不会被误当作任务。

## 快速上手

1. 在 DSH 的本地插件安装入口安装本项目（或发布后的包），重新加载页面。
2. 打开一个对话，右侧就是「用量与钱包」旁栏。它不依赖原生 Session Panel，也不占用右侧工具栏。
3. 想暂时收起：在 DSH 插件管理中禁用 `dsh-apple-sidebar`；重新启用后刷新页面即可恢复。

### 修改后重新构建

```powershell
node scripts/build.mjs
node --check lib/client.js
node tests/internals.test.mjs
```

`lib/client.js` 是构建产物；修改 `src/client.js` 或 `src/styles.css` 后重新运行构建，刷新 DSH 页面即可。`scripts/build.mjs` 会把 `src/styles.css` 内联进客户端 bundle。插件没有新的运行时依赖；测试复用本机 DSH profile 自带的 React，默认在 `~/.dsh/profiles/tauri` 查找，也可用环境变量 `DSH_PROFILE_DIR` 指定。

## 兼容性与验证

- 适用环境：本机 DSH Tauri 版（0.3.0-rc.4 系列，Web GUI `http://127.0.0.1:3080` 左右，profile `tauri`）。目标依赖：`contextActivity`、`tokenUsage`、`accountUi`、`remote.account.getBalance`、`sessions.list`、`sessions.retain(...).eventSource`，以及对话 DOM 的 `[data-conversation-content]` 挂载点和 `--dsh-chat-end-reserve` 布局变量。跨大版本升级后若这些契约变化，需要同步调整。
- **v0.3.0 真实 DSH 窗口验证**：
  - 刷新后对话右侧出现 360px 双环旁栏，聊天消息、输入框都为其让位，不被遮挡；
  - 双环、总 Token、请求次数、余额与任务卡均显示实时数据；自动化测试进行中能看到金额、Token、请求次数随步骤增长；
  - 点击刷新余额会从 `¥61.69` 更新到 `¥61.64` 并更新时间，充值外链按钮沿用已验证的官方 `topUpUrl` 通路；
  - 切到新对话时旁栏仍保留并显示零花费与「还没有进行中的任务」；切到另一条旧对话后双环、Token、请求次数、更新时间和任务状态都立即换成那条会话的数据；切回原对话后恢复实时数值。
- **自动化检查**：`pnpm run check`（或 `node tests/internals.test.mjs`）12 项全部通过：分时成本桶/模型/缓存计价、钱包格式与余额分类、任务活动状态机、真人指令过滤、时长格式、双环占比（含空/加载/零值/赠金隔离）、旧右侧栏标签迁移清理。
- **保留自 v0.1/v0.2 的验证**：深浅主题变量、手动刷新/30 秒自动同步、官方充值跳转、分时估算与任务状态机；旧右侧栏标签会在加载时被静默关闭。

## 开发与文件

```text
dsh-apple-sidebar/
├─ src/client.js             # 双环组件、数据钩子、价格计算、rail 挂载、旧标签迁移
├─ src/styles.css            # Apple 风深色玻璃、双环与明细样式、旁栏避让、浅深主题
├─ scripts/build.mjs         # 零依赖单文件构建（注入 CSS、包装模块加载器）
├─ lib/client.js             # 构建产物（被当前 DSH 加载）
├─ lib/index.js              # host 侧空壳，仅让 bundle 被 Cordis 识别
├─ cordis.patch.yml          # 注册 dsh-apple-sidebar bundle
├─ tests/internals.test.mjs  # 纯逻辑测试
└─ docs/screenshots/         # v0.2 内嵌版与 v0.3 对话旁栏版验证图
```

- 客户端 `inject`: `slots`、`sidebarRightTabs`（仅旧标签迁移桥）、`sidebarRight`、`sessions`、`remote`、`remote.account`、`accountUi`、`theme`、`locale`。
- **旁栏挂载**：`mountWalletRail(ctx)` 在 `[data-conversation-content]` 末尾挂载 `#dsh-apple-sidebar-rail-root`，用独立 React root 渲染；它对 `sessions.list`（当前会话 id）、`session.projections`（`tokenUsage`、`contextActivity`）、`session` 快照、`sessions.retain(...).eventSource`、`account-ui`、`theme` 建立订阅并自动清理。**不使用原生 Session Panel 插槽，也不再自动点开任何原生面板。**
- **投影读取**：`ctx.sessions.binding(id)?.session.projections.faceOf('tokenUsage' | 'contextActivity')` 返回可订阅快照；快照本身不带用量，必须从 session face 读取。
- **宽度与避让**：旁栏宽度 `--das-rail-width: min(clamp(300px, 30vw, 360px), max(250px, reserveMax - 24px))`；用 `:has(> #dsh-apple-sidebar-rail-root .das-rail)` 为对话容器写入 `--dsh-chat-end-reserve: calc(var(--das-rail-width) + 24px)`，交给 DSH 原生聊天布局让出消息与输入框的空间。
- **旧右侧栏迁移桥**：保留 `apple-sidebar` 的 `sidebarRightTabs` 注册空壳，仅用于让 v0.1.1 写进 localStorage 的旧会话正常启动；挂载后自动关闭旧标签并收起旧右侧栏。`retireLegacySidebarTab` / `retireLegacySidebarTabs` 有测试覆盖。

## 已知边界

- 这是基于 DSH provider usage 与公开价的**会话级估算器**，不是 DeepSeek 官方对账单；余额来自当前账户接口，充值成功回到 DSH 后通常需等下一次聚焦/轮询/手动刷新才更新。
- 旁栏是对话内容区上的绝对定位旁栏，**不是 DSH 原生右侧栏的一部分**；打开原生右侧文档/PDF 面板时，聊天区域本身会收窄，旁栏允许继续占用到窗口右边缘；若原生右侧栏很宽，可能只能看到较窄的旁栏（最小 250px）或需要更宽的窗口。
- 双环的占比只表示「本会话花费 vs 当前余额」的相对大小，不是预算、余额门槛或用量配额。
- 修改或停用插件：在 DSH 插件管理中禁用 `dsh-apple-sidebar` 即可移除旁栏与资料读取；重新启用后刷新页面。

## License

[MIT](LICENSE)
