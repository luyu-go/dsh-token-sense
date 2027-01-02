# Token Sense time budget

**English quick guide** — 中文完整说明见下方。

Token Sense gives the main DSH Agent a wall-clock budget for each new human task. By default it uses zero-token local heuristics: no extra model call and no API cost. Before the first model call it injects one plain user-role notice with a strong requirement and an explicit scope-trimming request, such as "用户强烈要求：15s 内完成。按这个时间压缩工作量：删减不必要的测试、重复验证和额外探索，只保留核心功能；可通过 reset_time_budget 工具推翻倒计时。", with no `<system-reminder>` wrapper and no plugin prefix; provenance remains in the message source metadata. Each later model step may receive one short countdown once a new 15-second bucket has been crossed (configurable), reminding the model to trim tests, repeated verification, and extra exploration to fit the remaining time. On the first model step after the deadline it injects one overdue notice telling the model to continue and finish the task, then stays silent. A task never stops on timeout; the model may override the countdown with the reset_time_budget tool, and calibration only tightens (each overrun 20%, early finish at most 10%). A real user interjection while a task is still running never resets or extends the timer. Three time-saving modes scale automatic estimates: **gentle** ×1.40, **normal** ×1.00 (default), and **aggressive** ×0.60. Aggressive saves the most tokens but a very short limit may be ignored by the model as unreasonable, so savings are not guaranteed. The mode applies to future automatic estimates; presets and manual adjustments stay exact. API estimation is explicit opt-in: it receives recent conversation plus bounded tool-call/tool-result context, and its answer is authoritative by default rather than being capped by the local heuristic (the selected mode then scales it). In heuristic mode, pure explanations, knowledge questions, and short poems/jokes keep a fixed 10-second local box; a bounded wording/style edit gets a 25-second box unless it escalates to multi-file work, integration, or verification; multi-step, large-scope, integration, and verification work scales up. In the Web/Desktop client, a **Time budget** button below the composer continuously shows `Remaining X / Total Y` (or `Overdue X / Total Y` past the deadline) for the active task and ticks automatically, and clears when the task ends. Clicking opens an anchored panel with live remaining/total/overdue time, +1/+5/−1 minute, side-by-side minute and second inputs to set the current task, and a separate preset for the next new task. Mode, API estimation, and advanced API cost controls are edited together on the plugin page under **Token Sense** and saved immediately. The pane reads live status through the read-only host status route, so polling never adds chat entries; adjustments still use the Host `/time-budget` command and create no chat message. The user can also change the current budget with standalone commands such as `time budget: 5m`, `extend: 2m`, `shorten: 1m`, or `clear budget`. It never interrupts the Agent or blocks tools.

- **Install:** install `dsh-token-sense` from npm (for example **Plugins** > **Add plugin**, or `dsh plugin --profile <profile> add dsh-token-sense`) and enable the `token-sense` row. You can also add this directory as a local bundle. Source and issues: [luyu-go/dsh-token-sense](https://github.com/luyu-go/dsh-token-sense).
- **Configure:** open the plugin's **Token Sense** configuration page to change the live mode, estimator, and the collapsed advanced API cost limits (timeout, max output tokens, context messages, optional heuristic cap). Those form edits are saved by DSH and take effect on the next task. Ordinary fields such as `reminderIntervalSeconds`, `language`, `minSeconds`, `maxSeconds`, and `includeSubagents` remain in `cordis.patch.yml` or a profile-level `- id: token-sense` override. The default is `estimator: heuristic`. Automatic budgets are deliberately tight: 5s–15min by default. Enabling API estimation makes the model estimate authoritative by default (`apiMaxHeuristicMultiple` defaults to `0`, no cap; a value from 1 to 10 adds an optional heuristic-relative safety cap). To choose the API route, pick an existing model for **Token Sense estimation** on that same plugin page (for example the configured free GLM model); leaving the picker unset uses the current conversation model. Failures fall back to heuristics. The table in the Chinese section lists every field; the defaults match `src/config.js` and the exported `Config` schema.
- **Cost and privacy:** the default heuristic mode sends no data anywhere and makes no API call. When API estimation is enabled, it sends the current task (up to 6,000 characters), attachment counts, and up to 12 recent conversation entries, including bounded tool-call names/arguments and truncated tool-result previews, through the selected DSH model route. Each reminder is stored in session history and increases later input tokens, so net token savings are not guaranteed. Use a larger `reminderIntervalSeconds` to reduce reminder overhead, or keep API mode off if tool context must not leave the machine.
- **Timing:** reminders appear only when the Agent next enters a model step; an idle Agent is never woken. A long tool call yields one current countdown on the next step, not a backlog. The budget counts wall time, including estimation wait (only in API mode), tool execution, and pauses within the task. Only real `source.kind: user` messages start a task; pure greetings, acknowledgements, and empty messages are ignored without an API call; subagents are skipped by default. Budget-adjustment commands change the current task instead of starting a new one.
- **Limits:** estimates can be wrong; there is no hard cutoff; timing state and the next-task preset are in memory and are lost when the plugin unloads or reloads; old reminders remain in history. Tested against DSH `0.4.0-rc.2`; `engines.dsh` is `>=0.3.0-rc.4 <0.5.0-0 || >=0.4.0-0 <0.5.0-0`, so 0.3.0-rc.4+ and 0.4.x prereleases and stable releases are matched under standard semver. Optional newer surfaces degrade safely when absent. The custom plugin-page form needs a DSH version that provides the plugin configuration slot. The package adds only `@deepseek-ai/schemastery` (normally already present in DSH) and no build step.

---

# Token Sense 时间预算插件

给 DeepSeek Harness 的主 Agent 一个“任务时间预算”：每个新的用户任务开始时，插件给出时间框，在第一次模型调用前只注入一条普通用户消息，例如 `用户强烈要求：15s 内完成。按这个时间压缩工作量：删减不必要的测试、重复验证和额外探索，只保留核心功能；可通过 reset_time_budget 工具推翻倒计时。`；之后默认每跨过 15 秒，在下一次模型调用前追加一条很短的剩余时间提醒（可配置为 5 秒等更紧刻度），提醒模型按剩余时间删减测试和重复验证。到点后的第一个模型步骤会注入一条“时间已到，请继续完成任务”的提醒，之后不再重复提醒。任务超时不会中断当前任务；模型可通过 `reset_time_budget` 工具推翻倒计时，另外后台校准仍会把后续同类任务预算缓慢收紧（每次超时 -20%，下限 ×0.5；提前完成最多 -10%），但不再把这件事写进提示。它用于节省 token 和约束范围，不会让 Agent 因时间到而结束任务。**温和 / 普通 / 激进** 三种时间节省模式默认普通，自动估算按模式缩短或放宽时间；模式和 API 估算设置统一位于 **插件页 → Token Sense**；模型沿用现有的 Token Sense estimation 选择（例如免费的 GLM）。

> 这只是模型可见的时间管理提示，**不会中止 Agent、禁用工具或强制结束回合**。是否遵守预算仍由模型决定。

## 行为

1. 当一次进入步骤的已认领消息里有真实用户消息（`role: user` 且 `source.kind: user`）且当前没有活动预算时，插件把它视为新任务并开始计时。任务进行中（Agent 尚未空闲）收到的用户插话只补充当前任务，**不会重新估算、重置或延长正在运行的计时**；任务结束（Agent 空闲且没有已武装的自动 Goal 续跑）后预算清除，下一条真实用户消息才会开始新任务。纯问候/致谢（如“你好”“谢谢”）或空消息在没有活动任务时清除旧状态但不启动新预算，也不发起 API 估算；任务进行中的“谢谢”同样只作为插话。
2. 默认使用零额外 token 的本地启发式，不发起 API 请求。只有显式设置 `estimator: api` 时才调用一次 DSH 模型（模型选择见下文）；启用后，包括纯解释、知识问答、短诗词在内的每个新用户任务都会交给模型估算，不再被强制锁在本地 10 秒档。估算模型会收到最近对话以及工具调用/结果的截断摘要，失败、超时或没有可用路由时自动回退启发式。自动预算限制在 `minSeconds`–`maxSeconds`（默认 5 秒–15 分钟），按当前模式缩放后取整到 5 秒。`apiMaxHeuristicMultiple` 默认 `0`，表示 API 结果不受本地启发式封顶；设为 1–10 时才启用可选的安全上限。用户手动调整的范围是 5 秒–24 小时。`estimator`、`apiTimeoutMs`、`apiMaxOutputTokens`、`apiContextMessages`、`apiMaxHeuristicMultiple` 和 `mode` 可在 **插件页 → Token Sense** 中实时修改，保存后下一个任务生效。
3. 首次注入的消息 `role: user`，正文是加重的强制语气加明确的压缩范围要求：`用户强烈要求：15s 内完成。按这个时间压缩工作量：删减不必要的测试、重复验证和额外探索，只保留核心功能；可通过 reset_time_budget 工具推翻倒计时。` 或英文等价文案。不使用 `<system-reminder>` 包装，不带 `[token-sense]` 前缀，也不写截止时间、已用/剩余时间、估算来源或提醒节奏；来源仍保留在消息的 `source` 元数据中供界面与审计使用。它不要求超时收尾。
4. 之后每次 `agent/pre-step`，只要距任务开始已跨过一个提醒间隔（默认 15 秒；E2E 补丁用 5 秒观察效果）且尚未到截止时间，就再追加一条短提醒，例如 `用户强烈要求：还剩 10s。按剩余时间删减测试、重复验证和额外探索，只保留核心功能；可通过 reset_time_budget 工具推翻倒计时。` 一个模型步骤最多一条：即使一次工具调用跨过多个间隔，也只告知**当前**剩余时间，不积压旧提醒。
5. 剩余不足 `min(30 秒, max(10 秒, 预算 × 20%))` 时，提醒只写 `用户强烈要求：只剩 5s。按剩余时间只保留核心功能，不再新增测试、重复验证或额外探索；可通过 reset_time_budget 工具推翻倒计时。` 到截止时间后的第一个模型步骤会追加一条“用户强烈要求：时间已到。请继续完成任务，不要因为超时结束任务。”，之后不再追加提醒。若同一模型步骤同时有调时间确认和倒计时，两者会合并成一条用户消息。
6. 不创建定时器、不唤醒空闲 Agent。提醒只在 Agent 自己下一次进入模型步骤时出现，因此“每 15 秒”是“每跨过一个提醒刻度后的下一次模型调用”，不是后台每 15 秒主动发起一次回复。

### 查询类任务的最低预算

- 只要任务需要上网搜索、查询 npm/GitHub/文档，或询问“有没有现成的工具/插件/方案”，启发式不会再套用 10 秒的快速回答档位，而是至少给 **30 秒** 查询时间；API 估算提示词同样要求查询/调研类请求给 30–90 秒而不是 5–10 秒。
- 普通直接回答与解释问题仍保留快速档位。

### 模型早期重设计时（`reset_time_budget`）

- **初始预算送达主模型后的 10 秒内**，主模型可调用无参工具 `reset_time_budget`（10 秒窗口从预算实际注入时起算，估算了 8 秒也不会占用模型的判断时间）。它只针对自动估算的预算（`heuristic` 或 `api`），每个任务成功重设一次；手动设置的预算、下一任务预设、已经重设过、已超过 10 秒窗口或已有重设在执行时都会被拒绝，并保留当前计时。
- 调用时插件把 `session.deriveMessages()` 返回的**当前主模型可见完整消息**原样交给 Token Sense 辅助模型：包括主模型原始系统指令、全部对话、助手工具调用与完整工具结果，不按 `apiContextMessages` 截断为最近若干条。估算提示词会要求它判断实际已完成与剩余工作，明确忽略 Token Sense 注入的时间要求、倒计时和重设通知，并按当前模式缩放后**从重设时刻重新计时**。
- `reset_time_budget` 不受 `estimator: heuristic` 限制，都会尝试调用 Token Sense 辅助模型（`Token Sense estimation` 选择器或显式/主模型路由）；没有可用 LLM 服务、模型路由、上下文读取失败或辅助模型超时/答复错误时，不修改原预算，只返回失败原因。成功只通过工具结果告知主模型新预算，不额外注入用户消息。
- 等待辅助模型期间如果任务切换、预算被手动调整/清除或插件卸载，过期重置会被丢弃，不会覆盖新状态。
- 工具说明会提示主模型主动使用：只要请求是跨文件功能、实现加测试或较长的工具/发布流程，即使初始预算看起来合理，也应在开始阶段调用一次重新评估，而不是等预算快耗尽才处理。

### 按真实耗时自适应校准

- 每个自动估算任务结束时，插件记录该类任务（如 `build`、`fix`、`answer`）的**实际墙钟耗时 / 分配预算**，并只在同类别上做**单调收紧**校准：超时是实质性惩罚，每次让后续同类任务的自动预算收紧 20%（连续超时叠加，下限 ×0.5）；提前完成也只收紧至多 10%。校准永远不会把后续预算调高，当前任务也不受本次结束记录影响。倍率再经过当前模式缩放，用于同类别下一次自动估算。
- 手动设置、下一任务预设、子 Agent、**以及用户在任务中被手动调过时间的任务**都不参与校准；任务结束计时仍按原规则立即清理。校准数据只保存在当前插件进程内，插件重载或卸载后清空，不会写到磁盘或上传，也不会跨重启恢复。

以下情况不会开始新预算：

- 合成的用户消息，例如目标驱动器的续跑消息、日程消息或其他插件注入的消息（它们的 `source.kind` 不是 `user`）。
- 子 Agent 会话，默认由 `includeSubagents: false` 跳过；这些会话通常已有父 Agent 的预算约束。
- 被拒绝的步骤、已取消的步骤。

同一任务运行期间，多个步骤共用一个截止时间。Goal 仍在执行且已武装自动续跑时，Agent 在轮次之间短暂空闲也不会清除预算；等到最后一轮结束，或 Goal 暂停、完成、阻塞、清除后，插件才结束当前计时并从界面移除。普通任务没有自动续跑，Agent 空闲即结束。任务结束后下一条真实用户消息会重新估算；下一任务预设仍保留。任务进行中的用户插话不会重置或延长计时。插件被卸载或重载时内存中的计时状态会清空，已有预算消息仍留在会话历史中。用户的时间调整指令会修改当前预算，而不会开启新任务。

### 时间节省模式

| 模式 | 自动估算倍率 | 相对普通模式 | 说明 |
|---|---:|---|---|
| `gentle` 温和 | ×1.40 | 时间多 40% | 更少催促，适合复杂或不想被时间压得太紧的任务。 |
| `normal` 普通（默认） | ×1.00 | 当前默认 | 保留当前启发式与 API 估算结果。 |
| `aggressive` 激进 | ×0.60 | 时间少 40% | 更省 token；但时间过短时有概率被 AI 当成不合理要求而忽视，可能反而没有 token 优化效果。 |

- 模式只缩放**之后的新自动估算**（启发式和 API 都适用）；当前任务、用户手动设置的时间、下一任务预设都不会被缩放。
- 在 **插件页 → Token Sense** 中切换，保存后立即写入配置并作用于下一个任务；不再提供 Web 面板模式按钮或 `/time-budget mode` 命令。要给出新的默认值，也可以在 profile 的 `token-sense` 配置中写 `mode`。
- 默认提醒间隔从 5 秒提高到 15 秒，长任务产生的倒计时消息减少约三分之二，进一步降低会话历史 token；需要更紧的节奏可配置 `reminderIntervalSeconds`。

## 用户调整时间

用户可以直接单独发送一条调整指令，插件在下一步前立即修改当前预算，不重新估算、不发起 API 请求。主 AI 会在下一次模型调用中收到一条确认消息，后续提醒按新截止时间计算；如果确认和倒计时落在同一步，会合并为一条消息。Web/Desktop 客户端还在输入框下方提供“时间预算”按钮，可以点按操作。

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
- 调整只能影响下一次模型步骤，无法改写已经发出的模型请求。确认消息只写新的时间要求，例如 `用户已将时间要求延长为 2m 00s。`，不会在调整后要求立即收尾。

### Web / Desktop 按钮

- 在 **Web / Desktop 客户端**，输入框下方带时钟图标的胶囊按钮会显示当前任务的 `剩余 X / 总预算 Y`；到截止时间仍未完成时显示 `已超时 X / 总预算 Y`。Goal 自动续跑期间即使 Agent 轮次间短暂空闲也继续保留；没有自动续跑时，任务结束后胶囊按钮恢复为无当前预算，不会一直计时。没有进行中的预算但设置了下一任务预设时显示 `下一任务 X`，否则显示 **时间预算 / Time budget**。**只打开面板不会执行命令或写入会话记录。**
- 面板是锚定在按钮上方的固定浮层（挂载到 `document.body`），不会撑高宿主底部单行 dock 或挤压相邻统计项，也不会改写其他区域的 DOM。
- 面板内的剩余时间、总预算、超时时间和下一任务预设会自动同步，不需要点击“查看”按钮：Host 通过只读的 Remote 状态通道返回精确时间戳，客户端每 250 毫秒本地刷新一次，并每秒向 Host 校准一次。
- 面板只显示当前模式，不能再在这里切换。请到 **插件页 → Token Sense** 修改模式和 API 成本设置；当前模式为激进时会显示“时间过短时有概率被 AI 当成不合理要求而忽视，可能反而没有 token 优化效果”的风险提示。
- 快捷按钮：`+1 分钟`、`+5 分钟`、`-1 分钟`。设置区把时间拆成并排的“分”和“秒”两个输入框，点击 **设置** 会修改当前任务；另一组输入框和 **设为下一任务** 只预设下一次新任务的时间，不影响当前任务。没有“取消限制”按钮。
- 当前任务没有预算时，`+/-` 会报错，**设置** 会新建一个手动预算；下一任务预设可在任何时刻设置或覆盖，并在下一次新的真实用户任务开始时生效，同时被消耗。
- 按钮调用 Host 的直连 `/time-budget` 命令，不发送聊天消息、不触发模型回复。每次实际调整会留下一条紧凑的命令结果记录（不是模型消息）；调整当前预算成功后，下一次模型调用仍会收到确认通知。下一任务预设不会额外向模型发送确认。
- 键盘与焦点：打开后焦点进入面板，`Esc` 或关闭按钮会回到时间预算触发按钮；操作期间按钮保持可聚焦并用禁用样式提示，避免焦点丢失。
- 同一能力也暴露为斜杠命令 `/time-budget [5m | extend 2m | shorten 1m | next 3m | next-clear | clear | status]`；面板会自动附加 `--lang zh|en`，让状态与确认跟随当前界面语言。模式不再由这个命令修改。
- 从旧版本升级后，如按钮没有立刻出现，在 **Plugins** 中重新启用本插件或刷新页面，让新的客户端入口加载。Web 按钮只在具有 Web 客户端的运行中出现；CLI/headless 仍使用文字指令。

## 估算方式

### API 估算（可选，默认关闭）

- 在配置中把 `estimator` 设为 `"api"` 后，通过 DSH 的 `ctx.llm` 调用一次辅助模型请求，不经过主 Agent 的 turn/step，也不会把估算结果写回对话。`estimator: "heuristic"`（默认）时完全不会调用 LLM。
- **模型选择优先级**：① 配置中的 `apiProvider` + `apiModel`（必须同时填写）；② DSH 插件的 **Token Sense** 插件页中为 **Token Sense estimation / Token Sense 时间估算** 选择的已有模型（由 DSH 的辅助模型选择器提供，可跟随当前会话模型、共享辅助模型或固定一个已有模型）；③ 未选择时默认跟随当前会话的 `provider` / `model`。模型选择器传递的推理强度设置会通过 `prepareCall` 应用；插件不读取或保存 API 密钥。
- 本 bundle 会额外插入 `auxiliary-model-token-sense-estimate` 行来提供上述模型选择控件。若运行组合没有辅助模型服务，插件仍可工作，API 模式会使用显式配置或当前会话模型；没有可用路由时回退启发式。
- 输入包括：当前用户任务（最多 6000 字符）、**任务类别标签（如 `build`，不含本地启发式秒数，避免锚定）**、附件数量（图片/文件），以及最多 `apiContextMessages` 条最近对话（默认 12 条）：真实用户消息、助手文本、助手发起的 `tool-call` 名称与截断参数（单条最多 240 字符）、工具结果的截断预览（单条最多 400 字符，带工具名与错误标记）。这些工具摘要只用于本次估算请求，不会写入会话。仍然不发送助手的推理内容（`reasoning`）。
- 模型调用的 `reset_time_budget` 走同一辅助模型路线，但发送主模型当前完整 `deriveMessages()` 上下文（不截断条数）；提示词要求忽略旧时间/倒计时/重设通知，并把“写大量测试、反复跑命令/构建/验证、调试循环”的实际工作量计入重新估算。
- 请求设置 `purpose: token-sense-estimate`、`maxTokens` 上限（默认 512），总超时默认 8000 毫秒。要求模型只返回一个 JSON：`{"seconds": 整数, "confidence": "low|medium|high", "reason": "一句话"}`。
- 提示词要求估算 **剩余墙钟时间**，利用最近对话与工具活动判断哪些步骤已经完成、哪些仍未完成；如果历史与当前请求无关就忽略历史。不再把本地启发式的具体秒数告诉辅助模型，只给一个未经校准的类别标签作为弱上下文，并要求它独立判断、**不确定时取较大的值并标 low 置信度**，不要把简短口语化的请求当成小任务。校准区间已按真实编码工作量上调：直接回答 5–10 秒，小型配置/添加 15–40 秒，单文件小改 25–60 秒，带测试的多文件功能 2–6 分钟，写数十个测试并反复跑命令/构建 4–15 分钟，大型重构/集成 10–30 分钟。提示词还明确要求：现有代码库上的完整功能若包含文档、完整测试、构建、git 操作和发布，通常应落在 **8–15 分钟**，不能只估写代码的时间。
- 模型回答会被解析、按 `minSeconds`–`maxSeconds` 夹取并取整，并经过**工程下限保护**：`build`/`refactor` 至少 90 秒、`fix`/`optimize` 至少 45 秒、`research`/`test`/`review` 至少 20 秒，其他类别不低于配置的 `minSeconds`。下限只抬高离谱的过低值，不会压低更大的模型估算；触发时结果标为 `low` 置信度。默认 `apiMaxHeuristicMultiple: 0` 不用本地启发式封顶；配置为 1–10 时才会额外应用该上限。空响应、非 JSON、错误结束、超时、没有 LLM 服务或没有模型路由时，改用启发式，并在日志中限频记录警告。
- 提示文本、最近对话和工具摘要会通过与 DSH 相同的模型提供方（或你指定的路由）发送；使用 DSH 已配置的认证，插件本身不读取、不保存 API 密钥。若在意数据外发，保持默认的 `estimator: heuristic` 即可。

### 启发式估算（默认，零额外 token）

默认的 `estimator: heuristic` 完全本地、确定、无网络请求。它读取用户任务文本、图片/文件附件数量和列表项，按以下信号估算：

- **直接回答类固定 10 秒**：没有附件、没有文件名、少于 3 个列表项、不超过 300 字符，且没有多步/大范围信号时，简单解释、知识问答、翻译/总结/润色，以及短诗词、对联、文案、祝福语、笑话、故事等一次成稿的请求，直接给 10 秒（`explain` 或 `answer`）。这是范围约束，不要求模型正好 10 秒完成。若包含函数、变量、代码、文件、报错、数据库等实际技术排查对象，则不会走这个 10 秒档。
- **明确“只回答、不操作”的提问也固定 10 秒**：例如“回答，不进行操作，有没有使用插件 github cli 优化 token，同时，为什么 npm 没有自述”虽然包含插件、token、npm 等技术词和“同时”并列问句，但因用户明确要求只回答、不操作，仍按一次直接回答处理。
- **评价/质疑类问题按直接回答处理**：例如“你这 15s 的插件预算你不觉得太紧了吗，辅助模型没有上下文做个蛋”会命中“不觉得……太……吗”的评价问句，固定 10 秒；不会再因为口语“做个蛋”被误判成开发任务。若同一句还明确要求动手（例如“你觉得合理吗？帮我实现这个功能”），则不会走直接回答档。开发类别只把“做个/写个 + 插件/脚本/程序/功能……”等带具体产物的说法算作任务，不再把“做个蛋”这类口语当成开发。
- 任务类型基线：无明确类别的普通小任务（例如“弄个图标，npm token 也搞好了”）为 **30 秒**；小改（错别字、重命名、格式化、单文件小修）最多 15 秒；**有界文案/样式修改**（同时出现“修改/调整/换”等动作和文案、文字、标题、样式、颜色、按钮、间距、提示、注释等小表面，且不是多文件、集成、验证或完整功能）归为 `edit`，基础 **25 秒**；一旦明确多文件、接口/数据库/UI 集成、测试、验证或完整功能，就按原大类升级。解释带代码/文件对象的技术问题为 30 秒；简单添加/配置（如添加一个模型或选项）最多 25 秒；修复/调试约 60 秒；测试约 25 秒；文档约 15 秒；调研/分析约 60 秒；优化约 75 秒；运维/发布约 30 秒；代码审查约 30 秒；插件/功能开发约 180 秒；重构/迁移约 210 秒。含多个类别时，其余类别各按基线的 25% 叠加（上限 180 秒）。简单添加如果包含数据库、认证、流式、并发、缓存、持久化、前端/后端等复杂集成信号，会回到对应的大类估算。上述基线均经当前模式倍率缩放，并叠加同类别真实耗时校准。
- 文本长度、编号/项目列表数量、明确提到的文件名数量、图片/文件附件、代码块。
- **工作量启发信号**：明确写出的测试点/测试用例/用例数量（例如“37 个测试点”）按数量增加预算（最高 +180 秒）；“反复测试/反复运行/重跑/逐轮验证/跑完再跑/测试与构建循环”等重复验证措辞会增加预算（最高 +80 秒）；修复类任务中出现堆栈、日志、复现、根因、偶发、多次重试等调试深度信号时追加预算（最高 +60 秒）。这些信号只匹配具体测试数量或重复验证/调试措辞，不改变普通短任务的既有基线。
- 多步连接词、大范围词（全部/整个/批量/端到端等）、集成复杂度（插件、API、数据库、流式、缓存、持久化、UI、CLI 等）、验证要求、详尽程度、不确定性与“简单/快速”等缩小范围词。多类别、多步骤、大范围、集成、验证与详尽要求按复杂程度叠乘，长列表、多文件、多代码块和附件也增加工作量；复杂任务会获得明显更多时间，最高 15 分钟。
- 历史回合数**不会**直接增加启发式预算：本地估算只看当前请求；需要历史上下文时，启用 API 模式让估算模型结合最近对话判断剩余工作。

启发式是经验规则，不是机器学习模型；它可能高估或低估。普通小任务从 30 秒起，纯问答/小改仍保持短时间；多步骤、大范围、集成与验证齐全的复杂任务会显著加时。需要更长时间时用户可用界面或指令手动延长。启用 API 后由模型结合上下文决定，不再默认受本地估计封顶。

## 配置

插件现在导出 `Config` schema（`index.js`）。其中 `mode` 与 API 估算成本字段标记为 `.volatile()`，可在 **插件页 → Token Sense** 配置区实时编辑并立即保存；其余字段（`reminderIntervalSeconds`、`language`、`minSeconds`、`maxSeconds`、`includeSubagents`）仍在补丁文件中配置。模型继续使用同一插件页上的 DSH 辅助模型选择控件（**Token Sense estimation**）。bundle 默认值在包的 [`cordis.patch.yml`](cordis.patch.yml)。当前 `desktop` profile 把本安装链接到工作区；常规包安装的位置是 `<profile>/node_modules/dsh-token-sense`。直接修改包内补丁只适合本地链接安装，普通安装更新或重装时可能被覆盖。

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
    # 留空时使用插件页中选择的 Token Sense 模型；未选择时跟随当前会话模型。
    # 也可同时填写 apiProvider 和 apiModel 固定一条已有模型路由。
    apiProvider: ''
    apiModel: ''
```

随后在 DSH 的 **插件页 → Token Sense** 中设置 API 估算方式（启发式 / API），需要时展开“API 成本高级设置”调整超时、最大输出 token、附带上下文条数和可选封顶倍数；这些都即时保存。模型继续使用同一插件页上的 **Token Sense estimation / Token Sense 时间估算** 选择已有模型（例如免费的 GLM；选项由 DSH 辅助模型设置提供），不需要再填 Provider/Model，也不需要单独填写 API 密钥。

| 字段 | 默认值 | 说明 |
|---|---|---|
| `estimator` | `"heuristic"` | `"heuristic"`（默认）：只用本地启发式，零额外模型请求；`"api"`：每个新用户任务（包括解释、知识问答、短诗词等直接回答类）都调用一次辅助模型估算，附带最近对话与截断的工具摘要；失败自动回退。 |
| `mode` | `"normal"` | 时间节省模式：`"gentle"`（×1.40）、`"normal"`（×1.00，默认）、`"aggressive"`（×0.60）。只缩放自动估算；手动/预设时间不变。激进模式可能因时间过短被 AI 忽视。 |
| `reminderIntervalSeconds` | `15` | 倒计时提醒的秒数刻度，整数 1–3600，默认已提高到 15 秒以节省提醒 token。每个模型步骤最多一条。 |
| `language` | `"auto"` | 提醒语言：`"auto"` 按当前任务文本是否含中日韩字符选择中文，否则英文；也可固定 `"zh"` 或 `"en"`。 |
| `apiProvider` | `""` | API 估算固定路由的 provider；必须与 `apiModel` 同时填写，只填一个会报配置错误。两者都为空时使用插件页中选择的模型（默认跟随当前会话模型）；通常只需使用页面上的模型选择器。 |
| `apiModel` | `""` | API 估算固定路由的模型 ID；必须与 `apiProvider` 同时填写。 |
| `apiTimeoutMs` | `8000` | 辅助估算的总超时，整数 500–60000。超时计入任务已用时间并回退启发式。 |
| `apiMaxOutputTokens` | `512` | 辅助估算的输出 token 上限，64–2048。 |
| `apiContextMessages` | `12` | 发送给估算模型的最近对话条目数，0–20；包含用户/助手文本、工具调用名称与截断参数、工具结果截断预览。`0` 表示只发送当前任务和附件数量。 |
| `apiMaxHeuristicMultiple` | `0` | API 估算相对本地启发式的可选安全上限倍数：默认 `0` 表示不封顶，让 API 结果生效；设为 1–10（可小数）时才按本地估计乘以该倍数封顶。 |
| `minSeconds` | `5` | 预算下限，5–3600；允许激进模式把极短自动估算压到 5 秒。 |
| `maxSeconds` | `900` | 预算上限，必须不小于 `minSeconds`，最大 86400；默认 15 分钟。 |
| `includeSubagents` | `false` | 是否也把子 Agent 当作独立任务；默认跳过，只服务于主 Agent。 |

默认的启发式运行不会因估算拖慢首个模型调用，也没有额外费用。需要 API 估算时，可把 `apiTimeoutMs` 调低（例如 3000）以减少首步等待，代价是更常回退启发式。

## 成本、缓存与限制

- **每条提醒都会进入持久会话历史。** 它是用户角色、带 `kind: token-sense` 与 `form: notice` 的 sourced 消息。默认 15 秒节奏比旧的 5 秒节奏减少约三分之二的倒计时消息；更紧的 5 秒节奏在长任务下仍会累积输入 token，直到压缩移除旧消息。到截止时间后完全停止提醒，不发送超时消息；同一步的调时间确认和倒计时会合并为一条。默认启发式、较低的提醒频率、插件页高级设置里的 API 上下文/输出限制都能减少开销；激进模式进一步缩短时间，但不保证 token 优化效果。
- 提醒追加在当前请求尾部，不重写已有的历史前缀，因此不会让此前的提示缓存整体失效。动态时间只出现在新追加的消息里。
- 倒计时只在模型步骤边界采样：如果上一步耗时 40 秒，下一次只会看到当前剩余时间，而不会收到多条补发提醒。模型在这一步内继续运行多久，插件无法在中途改写该请求。
- 预算是墙钟时间：包含 API 估算等待（仅 API 模式，最多超时时间）以及模型/工具执行时间。等待用户授权等阻塞时间在当前步之后仍会计入同一个任务；下一次真实用户消息会重新开始。启用 Goal 自动续跑时预算会跨越多个自动轮次保留；自动续跑结束时预算结束，界面不会保留已完成任务的时间或超时提示。
- 估算无法保证准确：API 估算也只是一次主观预测，启发式只是经验公式。插件只在当前进程内对同类别历史误差做轻量校准（不持久化、不跨重启恢复状态）。
- 不强制止损：到点不会中断模型或阻止工具调用。需要硬限制时，应另行使用工具超时、Goal/预算策略或人工停止。
- 多实例/重载：每个插件实例各自保存计时状态；重载后旧状态丢弃，新任务重新开始。同一会话同时只保留一个预算状态。
- 兼容性：在 DSH `0.4.0-rc.2` 上验证，`engines.dsh` 为 `>=0.3.0-rc.4 <0.5.0-0 || >=0.4.0-0 <0.5.0-0`，按标准 semver 明确覆盖 `0.3.0-rc.4` 及之后的 0.3.x、0.4.0 预发布版和 0.4.x 稳定版；不再宣称支持 0.2.x。旧版警告如果仍显示 `dsh-token-sense@0.4.0`，那是旧安装或旧市场缓存，请卸载后重装 `0.7.3` 并重启。较旧版本没有插件页配置挂载点或实时状态通道时会安全退化：倒计时与文本指令继续工作，插件页设置和实时状态控件按可用性挂载。依赖运行时已存在的 `node:crypto`、Cordis 提供的 `ctx.on`、`ctx.effect`、`ctx.get('llm')`、可选的 `ctx.get('auxiliaryModel')`，以及 DSH 自带的 `@deepseek-ai/schemastery`；没有构建步骤。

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
- [`client.js`](client.js)：Web 客户端的“时间预算”控件、**插件页 → Token Sense** 配置区（模式、API 估算与高级成本）、内联样式和中英文界面文案。
- [`src/engine.js`](src/engine.js)：预算状态机、新任务识别、用户调整指令、默认 15 秒刻度、到点静默停止提醒与生命周期清理。
- [`src/heuristic.js`](src/heuristic.js)：零 token 的确定性启发式。
- [`src/api.js`](src/api.js)：DSH LLM 辅助调用、提示词、超时、JSON 解析。
- [`src/messages.js`](src/messages.js)：预算/倒计时/调整确认消息的构造与中英文措辞。
- [`src/time-command.js`](src/time-command.js)：零 token 的时间调整指令与时长解析。
- [`src/ui-command.js`](src/ui-command.js)：界面命令 `/time-budget` 的参数、语言与用法解析。
- [`src/config.js`](src/config.js)：默认值、volatile 包装解包与校验；`index.js` 导出的 `Config` schema 驱动插件页配置表单。
- [`src/remote.js`](src/remote.js)：向 Web 客户端提供只读的实时预算状态通道。
- [`test/unit.test.mjs`](test/unit.test.mjs)：37 个 Node 内置测试运行器测试。
- [`test/e2e/`](test/e2e/)：可复现的真实 headless Host + 本地模拟 LLM 路由验证材料（不属于发布包）。
- [`cordis.patch.yml`](cordis.patch.yml)、[`package.json`](package.json)：bundle 清单、补丁（插件行 + 模型选择偏好行）和 Web 客户端入口声明。
- [`icon.svg`](icon.svg)：原创秒表与代币图标，使用与相邻官方插件一致的亮蓝渐变以兼顾深色界面。

运行测试：

```powershell
node --test test/unit.test.mjs
```

## 验证范围

47 个单元测试覆盖配置校验（含默认 `estimator: heuristic`、`mode: normal`、`reminderIntervalSeconds: 15`、`minSeconds: 5`、`apiMaxHeuristicMultiple: 0`、`apiContextMessages: 12`、`maxSeconds: 900`、`apiProvider`/`apiModel` 成对校验、设置 schema 枚举/倍数校验与 volatile 包装的实时读取）、启发式边界/排序（纯解释/知识问答/短诗词/笑话固定 10 秒、带代码对象的解释为 30 秒、普通小任务 30 秒、“弄个图标，npm token 也搞好了”为 30 秒、“我添加个dsh模型”为 25 秒、有界文案/样式小改为 25 秒且明确测试后升级、明确“只回答、不操作”的技术问题仍为 10 秒、“你不觉得……太……吗”评价问句为 10 秒且“做个蛋”不再误判为开发、插件/功能开发与大型重构会获得更多时间）、附件与列表增量、历史回合不再放大新任务、时间调整指令与时长解析、调整确认/无预算状态、普通用户消息形式的强硬范围压缩提示与倒计时文案（无 `<system-reminder>`、无插件前缀、无插件标记，要求按时间删减测试与重复验证，不讲超时收尾，到截止时间不再注入任何超时提示）、调时间确认与倒计时合并、下一任务预设的确认与清除、实时状态快照、API 解析/夹取/失败/超时、5 秒刻度（默认 15 秒）、长步骤不堆积、紧迫提醒、到点后不再注入任何提醒、跨任务重置、纯问候/空消息清除预算且不调用估算器、估算途中卸载、子 Agent 跳过、状态清理和 `apply` 接线（含默认启发式不调用 LLM、API 模式下直接回答/短诗词也调用模型且不被锁在 10 秒、估算请求包含工具调用/结果上下文、默认不封顶而配置 1.5 倍时才封顶、缺少 LLM 时限频警告、API 模式绑定辅助模型选择器并使用其路由）。测试还覆盖界面命令解析、`next`/`next-clear`、状态文本、待投递确认队列、Host 命令注册与下一步注入、温和/普通/激进模式从实时配置读取并缩放自动估算、手动与预设时间不被缩放、激进模式的风险提示、只读 Remote 状态通道的严格编码器与状态快照，以及 `package.json` 的客户端入口、`engines.dsh` 兼容范围、`client.js` 的插件页配置 section、`configForms` 接入和 slot 注册标记。新增覆盖显式测试量、反复验证和调试深度启发式，10 秒重设窗口边界与一次性、仅自动预算可重设、手动调整使在途重设失效、同类别自动任务完成后按真实耗时单调收紧校准、超时按 20% 递增惩罚且从不调高，手动预算与手动改过时间的任务不参与学习，任务进行中的用户插话不会重置或延长计时，以及无参 `reset_time_budget` 工具使用辅助路由、传递完整主模型上下文、忽略旧时间提示、成功后不再允许第二次重置。

端到端验证在独立的 `token-sense-e2e` headless profile 中进行，使用真实 DSH `0.4.0-rc.1` Host、真实 Cordis `agent/pre-step`、真实 `pwsh` 工具调用和本地模拟 LLM 适配器（仅替换模型提供方，不发真实网络请求）。三次运行均以 `completed` 结束，测试 profile、临时会话与日志已清理。为在 6 秒工具调用内观察倒计时，E2E 补丁把 `reminderIntervalSeconds` 设为 5；插件默认仍是 15 秒：

- **默认启发式运行**：mock 日志没有任何 `token-sense-estimate` 调用；第一次主模型请求只有普通用户消息（英文等价范围为 `The user strongly requires finishing within 35s...`）；执行 6 秒工具调用后，第二次主模型请求包含普通用户消息（英文等价范围为 `The user strongly requires finishing in 29s left...`），没有截止时间、已用时间、超时结果、`<system-reminder>` 包装或插件前缀。
- **API 模式运行**：在覆盖补丁中设置 `estimator: api`，并把 `auxiliary-model-token-sense-estimate` 的模型设为 `token-sense-test/picked-model`；真实 Host 的估算请求确实使用了这个选择。mock 返回 30 秒，默认不再用本地启发式封顶，所以直接采用 30 秒；第二次主模型请求同样只带简短倒计时。
- **界面命令运行**：真实 Host 中由测试插件在第二个模型步骤前调用 `/time-budget extend 2m --lang zh`（与 Web 控件使用同一条 Host 命令）；第二次主模型请求包含把 35 秒初始预算延长 2 分钟后的 `用户已将时间要求延长为 2m 35s。` 确认通知（若同一步恰有倒计时，两条会合并成一条），且消息记录中没有作为普通聊天消息出现的 `/time-budget` 命令文本。验证前会先删除旧日志，避免追加型 mock 日志混入上一次运行。

**真实 DeepSeek 远端模型路由未在本次验证中单独调用**。实时状态优先走 `typert` Remote 通道；由于当前 DSH Client 不会运行时发现插件动态注册的 Remote 能力（`dsh-api-remotes` 的能力集是构建期固定的），客户端现在回退到 Host 注册的只读 HTTP 路由 `/dsh-token-sense/status?sessionId=…`（普通 GET，不写入 `command/run`/`command/done` 会话记录，不产生模型消息），读取失败时显示明确错误而非“没有预算”。仍需在可见界面中确认面板布局、焦点与自动更新时间显示；本会话的桌面 CUA 访问授权请求超时，因此没有截图级视觉验证或真实鼠标点击验证。

## Support / 打赏

If Token Sense is useful to you, you can support its development via WeChat Pay. / 如果 Token Sense 对你有帮助，欢迎通过微信支付打赏支持开发。

<img src="wx.jpg" alt="WeChat Pay / 微信打赏码" width="280">

## License

[MIT](LICENSE)
