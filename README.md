# Token Sense time budget

**English quick guide** — 中文完整说明见下方。

Token Sense gives the main DSH Agent a wall-clock budget for each new human task. By default it uses zero-token local heuristics: no extra model call and no API cost. Before the first model call it injects one plain user-role requirement such as `用户要求：15s 内完成。`, with no `<system-reminder>` wrapper and no plugin prefix; provenance remains in the message source metadata. Each later model step may receive one short countdown once a new 5-second bucket has been crossed. Once the deadline passes, reminders stop and no overdue result is sent to the model. Budgets are intentionally tight scope constraints rather than effort predictions, so an Agent delivers the core result without extra exploration or repeated checks. API estimation is explicit opt-in: it receives recent conversation plus bounded tool-call/tool-result context, and its answer is authoritative by default rather than being capped by the local heuristic. In heuristic mode, pure explanations, knowledge questions, and short poems/jokes keep a fixed 10-second local box. In the Web/Desktop client, a **Time budget** button below the composer opens an anchored panel with +1/+5/−1 minute, clear-limit, and custom-duration controls; a **View budget** control reads the current budget on demand. The pane talks directly to the Host `/time-budget` command, so it creates no chat message. The user can also change the current budget with standalone commands such as `time budget: 5m`, `extend: 2m`, `shorten: 1m`, or `clear budget`. It is advisory: it never interrupts the Agent or blocks tools.

- **Install:** install `dsh-token-sense` from npm (for example **Plugins** > **Add plugin**, or `dsh plugin --profile <profile> add dsh-token-sense`) and enable the `token-sense` row. You can also add this directory as a local bundle. Source and issues: [luyu-go/dsh-token-sense](https://github.com/luyu-go/dsh-token-sense).
- **Configure:** edit `token-sense` in the bundle's `cordis.patch.yml`, or add a profile-level override `- id: token-sense` with a `config:` mapping. The default is `estimator: heuristic`. Automatic budgets are deliberately tight: 10s–15min by default. Enabling API estimation makes the model estimate authoritative by default (`apiMaxHeuristicMultiple` defaults to `0`, no cap; a value from 1 to 10 adds an optional heuristic-relative safety cap). To enable API estimation, set `estimator: api`; choose an existing model for **Token Sense estimation** under the plugin's settings page, or set both `apiProvider` and `apiModel` in config. With neither configured it uses the current conversation model, and failures fall back to heuristics. The table in the Chinese section lists every field; the defaults match `src/config.js`.
- **Cost and privacy:** the default heuristic mode sends no data anywhere and makes no API call. When API estimation is enabled, it sends the current task (up to 6,000 characters), attachment counts, and up to 12 recent conversation entries, including bounded tool-call names/arguments and truncated tool-result previews, through the selected DSH model route. Each reminder is stored in session history and increases later input tokens, so net token savings are not guaranteed. Use a larger `reminderIntervalSeconds` to reduce reminder overhead, or keep API mode off if tool context must not leave the machine.
- **Timing:** reminders appear only when the Agent next enters a model step; an idle Agent is never woken. A long tool call yields one current countdown on the next step, not a backlog. The budget counts wall time, including estimation wait (only in API mode), tool execution, and pauses within the task. Only real `source.kind: user` messages start a task; pure greetings, acknowledgements, and empty messages are ignored without an API call; subagents are skipped by default. Budget-adjustment commands change the current task instead of starting a new one.
- **Limits:** estimates can be wrong; there is no hard cutoff; state is in memory and is lost when the plugin unloads or reloads; old reminders remain in history. Tested against DSH `0.4.0-rc.1` (`engines.dsh: ^0.4.0-rc.1`); no additional npm dependencies or build step.

---

# Token Sense 时间预算插件

给 DeepSeek Harness 的主 Agent 一个“任务时间预算”：每个新的用户任务开始时，插件给出时间框，在第一次模型调用前只注入一句普通用户消息，例如 `用户要求：15s 内完成。`；之后每跨过 5 秒，在下一次模型调用前追加一条很短的剩余时间提醒。到点后停止提醒，不再向主模型追发“已超时”结果。它要的是**约束力**而不是预测精度：用偏紧的时间框压掉未要求的探索、工具调用、重复读取和重复检查，迫使 Agent 直接交付核心结果。

> 这只是模型可见的时间管理提示，**不会中止 Agent、禁用工具或强制结束回合**。是否遵守预算仍由模型决定。

## 行为

1. 当一次进入步骤的已认领消息里有真实用户消息（`role: user` 且 `source.kind: user`）时，插件把它视为新任务并开始计时，之前的任务状态被替换。纯问候/致谢（如“你好”“谢谢”）或空消息会清除旧预算但不启动新预算，也不发起 API 估算。
2. 默认使用零额外 token 的本地启发式，不发起 API 请求。只有显式设置 `estimator: api` 时才调用一次 DSH 模型（模型选择见下文）；启用后，包括纯解释、知识问答、短诗词在内的每个新用户任务都会交给模型估算，不再被强制锁在本地 10 秒档。估算模型会收到最近对话以及工具调用/结果的截断摘要，失败、超时或没有可用路由时自动回退启发式。自动预算限制在 `minSeconds`–`maxSeconds`（默认 10 秒–15 分钟）并取整到 5 秒。`apiMaxHeuristicMultiple` 默认 `0`，表示 API 结果不受本地启发式封顶；设为 1–10 时才启用可选的安全上限。用户手动调整的范围是 5 秒–24 小时。
3. 首次注入的消息 `role: user`，正文只有一句直接要求：`用户要求：15s 内完成。` 或 `User requirement: Finish this task in 15s.`。不再使用 `<system-reminder>` 包装，不带 `[token-sense]` 前缀，也不再写截止时间、已用/剩余时间、估算来源、提醒节奏或一长段收尾规则；来源仍保留在消息的 `source` 元数据中供界面与审计使用。若估算返回时预算已经耗尽，只提示“用户要求 … 内完成，但时间已到。立即交付当前结果。”，不报告超时秒数。
4. 之后每次 `agent/pre-step`，只要距任务开始已跨过一个 5 秒刻度且尚未到截止时间，就再追加一条短提醒，例如 `用户要求：还剩 10s。`。一个模型步骤最多一条：即使一次工具调用跨过多个 5 秒刻度，也只告知**当前**剩余时间，不积压旧提醒。
5. 剩余不足 `min(30 秒, max(10 秒, 预算 × 20%))` 时，提醒改为 `用户要求：只剩 5s，立即收尾。`。到了截止时间后插件**停止追加任何提醒**，不会向主模型发送“已超时 X 秒”或超时后的收尾指令。
6. 不创建定时器、不唤醒空闲 Agent。提醒只在 Agent 自己下一次进入模型步骤时出现，因此“每 5 秒”是“每跨过一个 5 秒刻度后的下一次模型调用”，不是后台每 5 秒主动发起一次回复。

以下情况不会开始新预算：

- 合成的用户消息，例如目标驱动器的续跑消息、日程消息或其他插件注入的消息（它们的 `source.kind` 不是 `user`）。
- 子 Agent 会话，默认由 `includeSubagents: false` 跳过；这些会话通常已有父 Agent 的预算约束。
- 被拒绝的步骤、已取消的步骤。

同一用户任务即使跨多个自动续跑回合，仍按同一个截止时间计时；出现下一条真实用户消息时才会重新估算。插件被卸载或重载时内存中的计时状态会清空，已有预算消息仍留在会话历史中，下一个新的用户任务会重新开始。用户的时间调整指令会修改当前预算，而不会开启新任务。

## 用户调整时间

用户可以直接单独发送一条调整指令，插件在下一步前立即修改当前预算，不重新估算、不发起 API 请求。主 AI 会在下一次模型调用中收到一条确认消息，后续提醒按新截止时间计算。Web/Desktop 客户端还在输入框下方提供“时间预算”按钮，可以点按操作。

| 用户消息 | 效果 |
|---|---|
| `时间调整：5分钟` / `time budget: 5m` | 把总预算设为 5 分钟（从本任务开始时间计，已用时间包含在内）。 |
| `延长：2分钟` / `extend: 2m` | 在当前截止时间上再加 2 分钟，总预算同增。 |
| `缩短：1分钟` / `shorten: 1m` | 把当前总预算和截止时间减少 1 分钟，最少保留 5 秒；不会反而延长。 |
| `取消时间限制` / `clear budget` | 取消当前任务的时间预算与后续倒计时提醒。 |

- 指令需要是**单独的一条用户消息**，不要和任务正文混在一起。允许“请 / 麻烦 / please”等礼貌前缀以及句末标点。
- 也识别常见自然说法，例如“把本次任务时间调整为 5 分钟”“缩短到 2 分钟”“再给我 2 分钟”“set the time limit to 90 seconds”“give me 2 more minutes”。为了减少误判，包含额外任务内容的句子（如“给我写一个 5 分钟的脚本”）不会被当作调整指令。
- 支持的单位：秒 / `s` / `sec` / `seconds`、分钟 / `m` / `min` / `minutes`、小时 / `h` / `hr` / `hours`，以及“半小时”“半分钟”；允许小数，取整到秒。手动调整范围 5 秒–24 小时。
- 当前没有预算时，`时间调整` 会从当前时刻新建一个手动预算；`延长` / `缩短` 返回“没有可调整的时间预算”；`取消` 在无预算时返回“没有进行中的时间预算”。已有预算时，设置/延长/缩短都会保留原开始时间并更新总预算与截止时间。
- 调整只能影响下一次模型步骤，无法改写已经发出的模型请求。确认消息只写新的时间要求，例如 `用户已将时间要求延长为 2m 00s。`；若新截止时间已过，会直接要求立即收尾。

### Web / Desktop 按钮

- 在 **Web / Desktop 客户端**，输入框下方会有一个带时钟图标的胶囊按钮 **时间预算 / Time budget**；点击后展开面板。**只打开面板不会执行命令或写入会话记录。**
- 面板是锚定在按钮上方的固定浮层（挂载到 `document.body`），不会撑高宿主底部单行 dock 或挤压相邻统计项，也不会改写其他区域的 DOM。
- 每次点击快捷按钮或提交自定义时长后，面板会显示该次操作返回的新剩余时间、总预算与已用时间。关闭面板会清空这份本地状态，避免之后显示过期的剩余时间。
- 标题右侧的 **查看当前预算 / View budget** 按钮可显式读取当前剩余时间、总预算与已用时间；它会执行一次 `/time-budget status --lang zh|en`，因此也会在会话中留下一条命令结果记录。打开面板本身不会自动执行它。
- 快捷按钮：`+1 分钟`、`+5 分钟`、`-1 分钟`、`取消限制`；下方输入框可填写任意支持的时间（如 `5m`、`90s`、`1h`）并点击 **设置**。空输入、非法时长或没有可调整预算时会显示错误。
- 按钮调用 Host 的直连 `/time-budget` 会话命令，不发送聊天消息、不触发模型回复。**每次实际调整会执行一次会话命令**，所以会话中会留下一条紧凑的命令结果记录（显示新的剩余时间），该记录不是模型消息；调整成功后，下一次模型调用还会收到一条确认通知（与文字指令相同）。
- 界面只影响当前任务：在任务运行中调整最有用。没有进行中的预算时，`+/-` 会报错，`取消限制` 是空操作，`设置` 会按文字指令的语义新建一个手动预算。
- 键盘与焦点：打开后焦点进入面板，`Esc` 或关闭按钮会回到 **时间预算** 按钮；操作期间按钮保持可聚焦并用禁用样式提示，避免焦点丢失。
- 同一能力也暴露为斜杠命令 `/time-budget [5m | extend 2m | shorten 1m | clear | status]`；面板会自动附加 `--lang zh|en`，让状态与确认跟随当前界面语言。
- 从旧版本升级后，如按钮没有立刻出现，在 **Plugins** 中重新启用本插件或刷新页面，让新的客户端入口加载。Web 按钮只在具有 Web 客户端的运行中出现；CLI/headless 仍使用文字指令。

## 估算方式

### API 估算（可选，默认关闭）

- 在配置中把 `estimator` 设为 `"api"` 后，通过 DSH 的 `ctx.llm` 调用一次辅助模型请求，不经过主 Agent 的 turn/step，也不会把估算结果写回对话。`estimator: "heuristic"`（默认）时完全不会调用 LLM。
- **模型选择优先级**：① 配置中的 `apiProvider` + `apiModel`（必须同时填写）；② DSH 插件的 **Token Sense** 设置页中为 **Token Sense estimation / Token Sense 时间估算** 选择的已有模型（由 DSH 的辅助模型选择器提供，可跟随当前会话模型、共享辅助模型或固定一个已有模型）；③ 未选择时默认跟随当前会话的 `provider` / `model`。模型选择器传递的推理强度设置会通过 `prepareCall` 应用；插件不读取或保存 API 密钥。
- 本 bundle 会额外插入 `auxiliary-model-token-sense-estimate` 行来提供上述模型选择控件。若运行组合没有辅助模型服务，插件仍可工作，API 模式会使用显式配置或当前会话模型；没有可用路由时回退启发式。
- 输入包括：当前用户任务（最多 6000 字符）、本地启发式秒数、附件数量（图片/文件），以及最多 `apiContextMessages` 条最近对话（默认 12 条）：真实用户消息、助手文本、助手发起的 `tool-call` 名称与截断参数（单条最多 240 字符）、工具结果的截断预览（单条最多 400 字符，带工具名与错误标记）。这些工具摘要只用于本次估算请求，不会写入会话。仍然不发送助手的推理内容（`reasoning`）。
- 请求设置 `purpose: token-sense-estimate`、`maxTokens` 上限（默认 512），总超时默认 8000 毫秒。要求模型只返回一个 JSON：`{"seconds": 整数, "confidence": "low|medium|high", "reason": "一句话"}`。
- 提示词要求估算 **剩余墙钟时间**，利用最近对话与工具活动判断哪些步骤已经完成、哪些仍未完成；如果历史与当前请求无关就忽略历史。它被明确告知本地启发式只是粗略参考、不是上限，必须结合任务与上下文自行给出更高或更低的估算。典型区间仍为：直接回答 5–10 秒，小型配置/添加 15–30 秒，单文件小改 25–45 秒，带测试的多文件功能 45–120 秒，大型重构/集成 2–6 分钟。
- 模型回答会被解析、按 `minSeconds`–`maxSeconds` 夹取并取整。默认 `apiMaxHeuristicMultiple: 0` 不再用本地启发式封顶；配置为 1–10 时才会额外应用该上限。空响应、非 JSON、错误结束、超时、没有 LLM 服务或没有模型路由时，改用启发式，并在日志中限频记录警告。
- 提示文本、最近对话和工具摘要会通过与 DSH 相同的模型提供方（或你指定的路由）发送；使用 DSH 已配置的认证，插件本身不读取、不保存 API 密钥。若在意数据外发，保持默认的 `estimator: heuristic` 即可。

### 启发式估算（默认，零额外 token）

默认的 `estimator: heuristic` 完全本地、确定、无网络请求。它读取用户任务文本、图片/文件附件数量和列表项，按以下信号估算：

- **直接回答类固定 10 秒**：没有附件、没有文件名、少于 3 个列表项、不超过 300 字符，且没有多步/大范围信号时，简单解释、知识问答、翻译/总结/润色，以及短诗词、对联、文案、祝福语、笑话、故事等一次成稿的请求，直接给 10 秒（`explain` 或 `answer`）。这是范围约束，不要求模型正好 10 秒完成。若包含函数、变量、代码、文件、报错、数据库等实际技术排查对象，则不会走这个 10 秒档。
- **明确“只回答、不操作”的提问也固定 10 秒**：例如“回答，不进行操作，有没有使用插件 github cli 优化 token，同时，为什么 npm 没有自述”虽然包含插件、token、npm 等技术词和“同时”并列问句，但因用户明确要求只回答、不操作，仍按一次直接回答处理。
- **评价/质疑类问题按直接回答处理**：例如“你这 15s 的插件预算你不觉得太紧了吗，辅助模型没有上下文做个蛋”会命中“不觉得……太……吗”的评价问句，固定 10 秒；不会再因为口语“做个蛋”被误判成开发任务。若同一句还明确要求动手（例如“你觉得合理吗？帮我实现这个功能”），则不会走直接回答档。开发类别只把“做个/写个 + 插件/脚本/程序/功能……”等带具体产物的说法算作任务，不再把“做个蛋”这类口语当成开发。
- 任务类型基线：无明确类别的普通小任务（例如“弄个图标，npm token 也搞好了”）为 **30 秒**；小改（错别字、重命名、格式化、单文件小修）最多 15 秒；解释带代码/文件对象的技术问题为 30 秒；简单添加/配置（如添加一个模型或选项）最多 25 秒；修复/调试约 40 秒；测试约 20 秒；文档约 15 秒；调研/分析约 45 秒；优化约 45 秒；运维/发布约 25 秒；代码审查约 25 秒；插件/功能开发约 60 秒；重构/迁移约 90 秒。简单添加如果包含数据库、认证、流式、并发、缓存、持久化、前端/后端等复杂集成信号，会回到对应的大类估算。
- 文本长度、编号/项目列表数量、明确提到的文件名数量、图片/文件附件、代码块。
- 多步连接词、大范围词（全部/整个/批量/端到端等）、集成复杂度（插件、API、数据库、流式、缓存、持久化、UI、CLI 等）、验证要求、详尽程度、不确定性与“简单/快速”等缩小范围词；这些倍率也已压低，避免小任务被层层放大。
- 历史回合数**不会**直接增加启发式预算：本地估算只看当前请求；需要历史上下文时，启用 API 模式让估算模型结合最近对话判断剩余工作。

启发式是经验规则，不是机器学习模型；它可能高估或低估。普通小任务从 30 秒起，纯问答/小改仍偏紧；复杂任务按类别和信号适度放宽。需要更长时间时用户可用界面或指令手动延长。启用 API 后由模型结合上下文决定，不再默认受本地估计封顶。

## 配置

`token-sense` 行本身没有导出表单 schema，估算器、提醒间隔等配置仍通过补丁文件编辑；API 估算的模型则有 DSH 辅助模型提供的选择控件。bundle 默认值在包的 [`cordis.patch.yml`](cordis.patch.yml)。当前 `desktop` profile 把本安装链接到工作区；常规包安装的位置是 `<profile>/node_modules/dsh-token-sense`。直接修改包内补丁只适合本地链接安装，普通安装更新或重装时可能被覆盖。

推荐在 **profile 的用户补丁**（`$DSH_HOME/profiles/<profile>/cordis.patch.yml`）末尾覆盖 `token-sense` 行。匹配覆盖会整体替换该行的 `config`；省略的字段回落到 [src/config.js](src/config.js) 的代码默认值（与本包默认值相同）。下面是更省 token 的实用组合（零额外模型请求、30 秒刻度）：

```yaml
- id: token-sense
  config:
    estimator: heuristic
    reminderIntervalSeconds: 30
```

保存后可在 **Plugins** 中重新启用本插件，或重启 DSH 使其生效。用户补丁层在升级 bundle 后仍保留。不要把自定义值写进 profile 的 `node_modules` 包文件。

启用 API 估算时，可把用户补丁中的 `token-sense` 行改成：

```yaml
- id: token-sense
  config:
    estimator: api
    # 留空时使用插件设置页中选择的 Token Sense 模型；未选择时跟随当前会话模型。
    # 也可同时填写 apiProvider 和 apiModel 固定一条已有模型路由。
    apiProvider: ''
    apiModel: ''
```

随后在 DSH 的 **Plugins → Token Sense → Settings / 设置** 中为 **Token Sense estimation / Token Sense 时间估算** 选择已有模型（选项由 DSH 辅助模型设置提供）。不需要单独填写 API 密钥。

| 字段 | 默认值 | 说明 |
|---|---|---|
| `estimator` | `"heuristic"` | `"heuristic"`（默认）：只用本地启发式，零额外模型请求；`"api"`：每个新用户任务（包括解释、知识问答、短诗词等直接回答类）都调用一次辅助模型估算，附带最近对话与截断的工具摘要；失败自动回退。 |
| `reminderIntervalSeconds` | `5` | 倒计时提醒的秒数刻度，整数 1–3600。每个模型步骤最多一条。 |
| `language` | `"auto"` | 提醒语言：`"auto"` 按当前任务文本是否含中日韩字符选择中文，否则英文；也可固定 `"zh"` 或 `"en"`。 |
| `apiProvider` | `""` | API 估算固定路由的 provider；必须与 `apiModel` 同时填写，只填一个会报配置错误。两者都为空时使用插件设置页中选择的模型（默认跟随当前会话模型）。 |
| `apiModel` | `""` | API 估算固定路由的模型 ID；必须与 `apiProvider` 同时填写。 |
| `apiTimeoutMs` | `8000` | 辅助估算的总超时，整数 500–60000。超时计入任务已用时间并回退启发式。 |
| `apiMaxOutputTokens` | `512` | 辅助估算的输出 token 上限，64–2048。 |
| `apiContextMessages` | `12` | 发送给估算模型的最近对话条目数，0–20；包含用户/助手文本、工具调用名称与截断参数、工具结果截断预览。`0` 表示只发送当前任务和附件数量。 |
| `apiMaxHeuristicMultiple` | `0` | API 估算相对本地启发式的可选安全上限倍数：默认 `0` 表示不封顶，让 API 结果生效；设为 1–10（可小数）时才按本地估计乘以该倍数封顶。 |
| `minSeconds` | `10` | 预算下限，5–3600；也是极短非问候任务的估算值。 |
| `maxSeconds` | `900` | 预算上限，必须不小于 `minSeconds`，最大 86400；默认 15 分钟。 |
| `includeSubagents` | `false` | 是否也把子 Agent 当作独立任务；默认跳过，只服务于主 Agent。 |

默认的启发式运行不会因估算拖慢首个模型调用，也没有额外费用。需要 API 估算时，可把 `apiTimeoutMs` 调低（例如 3000）以减少首步等待，代价是更常回退启发式。

## 成本、缓存与限制

- **每条提醒都会进入持久会话历史。** 它是用户角色、带 `kind: token-sense` 与 `form: notice` 的 sourced 消息。5 秒节奏在长任务、多步骤下仍然会累积输入 token，直到压缩移除旧消息；但到点后立即停止，不会追加超时提醒。本插件通过缩短任务时间、减少提示文字、避免重复检查来争取净节省，不保证每个任务都更省 token。把间隔调大或保持默认启发式都能减少开销。
- 提醒追加在当前请求尾部，不重写已有的历史前缀，因此不会让此前的提示缓存整体失效。动态时间只出现在新追加的消息里。
- 5 秒倒计时只在模型步骤边界采样：如果上一步耗时 40 秒，下一次只会看到当前剩余时间，而不会收到 8 条补发提醒。模型在这一步内继续运行多久，插件无法在中途改写该请求。
- 预算是墙钟时间：包含 API 估算等待（仅 API 模式，最多超时时间）以及模型/工具执行时间。等待用户授权等阻塞时间在当前步之后仍会计入同一个任务；下一次真实用户消息会重新开始。不同自动续跑回合之间也会按墙钟延续。
- 估算无法保证准确：API 估算也只是一次主观预测，启发式只是经验公式。插件不校准历史误差，不保存统计，也不跨重启恢复状态。
- 不强制止损：到点不会中断模型或阻止工具调用。需要硬限制时，应另行使用工具超时、Goal/预算策略或人工停止。
- 多实例/重载：每个插件实例各自保存计时状态；重载后旧状态丢弃，新任务重新开始。同一会话同时只保留一个预算状态。
- 兼容性：针对 DSH `0.4.0-rc.1` 编写，`engines.dsh` 为 `^0.4.0-rc.1`。依赖运行时已存在的 `node:crypto` 和 Cordis 提供的 `ctx.on`、`ctx.effect`、`ctx.get('llm')`、可选的 `ctx.get('auxiliaryModel')`；没有额外的 npm 依赖或构建步骤。

## 安装

插件已发布到 npm：[dsh-token-sense](https://www.npmjs.com/package/dsh-token-sense)，源码在 [luyu-go/dsh-token-sense](https://github.com/luyu-go/dsh-token-sense)。

在支持插件管理的 DSH 中，可直接安装 npm 包：

```powershell
dsh plugin --profile <profile> add dsh-token-sense
```

也可以在 **Plugins** 页面选择 **Add plugin** 并填写 `dsh-token-sense`。安装后在 **Plugins** 中启用 `token-sense` 行（必要时重启 DSH），在新会话里发一个任务即可生效，不需要创建工具或配置系统提示段。

也可以把本目录作为本地 bundle 安装/启用：在 DSH 的插件管理 API 中执行 `install_bundle`，目标指向本目录；或者在 **Plugins** 页面选择 **Add plugin** 并选择本目录。

也可以用作任意 DSH profile 的本地目录 bundle：

1. 确认该 profile 的 DSH 版本与 `engines.dsh` 兼容。
2. 把本目录安装/链接到该 profile 的插件依赖，并让 profile 的 bundle 列表包含 `dsh-token-sense`。
3. 使用插件管理器完成组合，或重启 DSH，让补丁插入 `auxiliary-model-token-sense-estimate` 与 `token-sense` 行。

## 文件

- [`index.js`](index.js)：Cordis Host 插件入口、`agent/pre-step` 包装、API 估算接线和清理。
- [`client.js`](client.js)：Web 客户端的“时间预算”控件、内联样式和中英文界面文案。
- [`src/engine.js`](src/engine.js)：预算状态机、新任务识别、用户调整指令、5 秒刻度、到点停止提醒与生命周期清理。
- [`src/heuristic.js`](src/heuristic.js)：零 token 的确定性启发式。
- [`src/api.js`](src/api.js)：DSH LLM 辅助调用、提示词、超时、JSON 解析。
- [`src/messages.js`](src/messages.js)：预算/倒计时/调整确认消息的构造与中英文措辞。
- [`src/time-command.js`](src/time-command.js)：零 token 的时间调整指令与时长解析。
- [`src/ui-command.js`](src/ui-command.js)：界面命令 `/time-budget` 的参数、语言与用法解析。
- [`src/config.js`](src/config.js)：默认值与校验。
- [`test/unit.test.mjs`](test/unit.test.mjs)：33 个 Node 内置测试运行器测试。
- [`test/e2e/`](test/e2e/)：可复现的真实 headless Host + 本地模拟 LLM 路由验证材料（不属于发布包）。
- [`cordis.patch.yml`](cordis.patch.yml)、[`package.json`](package.json)：bundle 清单、补丁（插件行 + 模型选择偏好行）和 Web 客户端入口声明。
- [`icon.svg`](icon.svg)：原创秒表与代币图标，使用与相邻官方插件一致的亮蓝渐变以兼顾深色界面。

运行测试：

```powershell
node --test test/unit.test.mjs
```

## 验证范围

33 个单元测试覆盖配置校验（含默认 `estimator: heuristic`、`apiMaxHeuristicMultiple: 0`、`apiContextMessages: 12`、`minSeconds: 10`、`maxSeconds: 900`、`apiProvider`/`apiModel` 成对校验）、启发式边界/排序（纯解释/知识问答/短诗词/笑话固定 10 秒、带代码对象的解释为 30 秒、普通小任务 30 秒、“弄个图标，npm token 也搞好了”为 30 秒、“我添加个dsh模型”为 25 秒、明确“只回答、不操作”的技术问题仍为 10 秒、“你不觉得……太……吗”评价问句为 10 秒且“做个蛋”不再误判为开发）、附件与列表增量、历史回合不再放大新任务、时间调整指令与时长解析、调整确认/无预算状态、普通用户消息形式的短提示与倒计时文案（无 `<system-reminder>`、无插件前缀、无“预算”字样）、API 解析/夹取/失败/超时、5 秒刻度、长步骤不堆积、紧迫提醒、到点后不再注入任何超时提醒、跨任务重置、纯问候/空消息清除预算且不调用估算器、估算途中卸载、子 Agent 跳过、状态清理和 `apply` 接线（含默认启发式不调用 LLM、API 模式下直接回答/短诗词也调用模型且不被锁在 10 秒、估算请求包含工具调用/结果上下文、默认不封顶而配置 1.5 倍时才封顶、缺少 LLM 时限频警告、API 模式绑定辅助模型选择器并使用其路由）。测试还覆盖界面命令解析、状态文本、待投递确认队列、Host 命令注册与下一步注入，以及 `package.json` 的客户端入口和 `client.js` 的 slot 注册标记。

端到端验证在独立的 `token-sense-e2e` headless profile 中进行，使用真实 DSH `0.4.0-rc.1` Host、真实 Cordis `agent/pre-step`、真实 `pwsh` 工具调用和本地模拟 LLM 适配器（仅替换模型提供方，不发真实网络请求）。三次运行均以 `completed` 结束，测试 profile、临时会话与日志已清理：

- **默认启发式运行**：mock 日志没有任何 `token-sense-estimate` 调用；第一次主模型请求只有普通用户消息 `User requirement: Finish this task in 30s.`；执行 6 秒工具调用后，第二次主模型请求包含普通用户消息 `User requirement: 24s left.`，没有截止时间、已用时间、超时结果、`<system-reminder>` 包装或插件前缀。
- **API 模式运行**：在覆盖补丁中设置 `estimator: api`，并把 `auxiliary-model-token-sense-estimate` 的模型设为 `token-sense-test/picked-model`；真实 Host 的估算请求确实使用了这个选择。mock 返回 30 秒，默认不再用本地启发式封顶，所以直接采用 30 秒；第二次主模型请求同样只带简短倒计时。
- **界面命令运行**：真实 Host 中由测试插件在第二个模型步骤前调用 `/time-budget extend 2m --lang zh`（与 Web 控件使用同一条 Host 命令）；第二次主模型请求包含 `用户已将时间要求延长为 2m 30s。` 确认通知，且消息记录中没有作为普通聊天消息出现的 `/time-budget` 命令文本。

**真实 DeepSeek 远端模型路由未在本次验证中单独调用**。通过 `cordis_inspect` 确认 `conversation.composer.dock` 中已注册且活动的 `token-sense-time-budget` 控件；界面代码经过一次独立审阅并修复了展开高度、反馈清空、语言切换与焦点问题，但本会话的桌面 CUA 访问授权请求超时，因此仍没有截图级视觉验证或真实鼠标点击验证。插件设置页中的模型选择控件、插件详情页、图标与控件在桌面界面中的实际渲染外观仍需在可见界面中确认。

## Support / 打赏

If Token Sense is useful to you, you can support its development via WeChat Pay. / 如果 Token Sense 对你有帮助，欢迎通过微信支付打赏支持开发。

<img src="wx.jpg" alt="WeChat Pay / 微信打赏码" width="280">

## License

[MIT](LICENSE)
