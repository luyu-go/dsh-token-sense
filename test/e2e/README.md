# Token Sense end-to-end check

This directory holds a reproducible integration check that runs the real DSH Host and Cordis `agent/pre-step` pipeline in an isolated headless profile. A local mock LLM adapter replaces only the model provider, so the check needs no network or API key.

Files:

- `mock-llm-bundle/`: a test-only LLM adapter. It would answer a `purpose: token-sense-estimate` request with a 30-second estimate, asks the main Agent to call `pwsh` (or `bash`) for a 6-second sleep on its first main call, and returns `E2E_DONE` on its second. The default run below does not trigger the estimate request.
- `ui-command-plugin/`: a test-only Host plugin that calls `/time-budget extend 2m --lang zh` before the second model step, matching the Web control's Host command without sending a chat message.
- `token-sense.patch.yml`: overlay that inserts the mock adapter and points the headless default model at `token-sense-test/mock-model`.
- `api-mode.patch.yml`: optional overlay that enables `estimator: api` and pins `auxiliary-model-token-sense-estimate` to the mock route `token-sense-test/picked-model`.
- `ui-command.patch.yml`: optional overlay that inserts the `ui-command-plugin` Host row.
- No logs or profiles are kept: the verification profile and its session are temporary.

## Run manually

Use a unique profile name that you are willing to delete afterward. These steps modify only that test profile, not the desktop profile.

```powershell
$root = (Get-Location).Path
$profile = 'token-sense-e2e'
dsh $profile --from-default-profile headless --dump-config | Out-Null
dsh plugin --profile $profile add "file:$root" "file:$root\test\e2e\mock-llm-bundle"
$env:TOKEN_SENSE_E2E_LOG = Join-Path $root 'test\e2e\mock.log'
dsh $profile --patch (Join-Path $root 'test\e2e\token-sense.patch.yml') --permission-mode danger-full-access --approval-policy never --json 'E2E: run the 6 second check, then reply with E2E_DONE.' > test\e2e\run.stdout.jsonl
node test\e2e\verify.cjs test\e2e\mock.log test\e2e\run.stdout.jsonl
```

`dsh plugin add` selects `dsh-token-sense` as a bundle automatically, so the overlay inserts only the mock adapter. `TOKEN_SENSE_E2E_LOG` receives NDJSON records with every model call's purpose, tool names, and messages.

## Expected result

- Exit code `0`; final answer `E2E_DONE`; turn reason `completed`.
- No `token-sense-estimate` call occurs: the default heuristic mode is zero-request.
- The first main call has one plain user-role `source.kind: token-sense` message such as `User requirement: Finish this task in 35s. Do not end the task on timeout.`; it has no `<system-reminder>` wrapper, plugin prefix, deadline, elapsed time, estimator label, or adjustment hint.
- A `pwsh` or `bash` tool call sleeps for 6 seconds.
- The second main call has the original requirement message **and** a short reminder like `User requirement: 29s left.` (the exact remaining time moves with elapsed model, tool, and pre-step time around the 6-second sleep). Reaching the deadline adds no notice at all; the initial requirement already tells the model not to end the task on timeout. The verifier rejects overdue-result prose.

To exercise API mode, run the same steps with `api-mode.patch.yml`, write the mock log and stdout to separate files, and pass `api` as the third argument to the verifier:

```powershell
$env:TOKEN_SENSE_E2E_LOG = Join-Path $root 'test\e2e\mock-api.log'
dsh $profile --patch (Join-Path $root 'test\e2e\api-mode.patch.yml') --permission-mode danger-full-access --approval-policy never --json 'E2E: run the 6 second check, then reply with E2E_DONE.' > test\e2e\run-api.stdout.jsonl
node test\e2e\verify.cjs test\e2e\mock-api.log test\e2e\run-api.stdout.jsonl api
```

That run records one `purpose: token-sense-estimate` call with model `picked-model` before the first main call. The mock answers 30 seconds; since `apiMaxHeuristicMultiple` defaults to `0` (no local-heuristic cap), the API estimate is used directly and a short countdown follows the 6-second tool.

To exercise the Host command used by the Web control, create the profile with the additional local dependency and run with both the normal and UI overlay patches:

```powershell
dsh plugin --profile $profile add "file:$root\test\e2e\ui-command-plugin"
$env:TOKEN_SENSE_E2E_LOG = Join-Path $root 'test\e2e\mock-ui.log'
dsh $profile --patch (Join-Path $root 'test\e2e\token-sense.patch.yml') --patch (Join-Path $root 'test\e2e\ui-command.patch.yml') --permission-mode danger-full-access --approval-policy never --json 'E2E: run the 6 second check, then reply with E2E_DONE.' > test\e2e\run-ui.stdout.jsonl
node test\e2e\verify.cjs test\e2e\mock-ui.log test\e2e\run-ui.stdout.jsonl ui
```

The E2E overlays set `reminderIntervalSeconds: 5` so a 6-second tool call crosses a reminder bucket; the plugin default is 15 seconds. This run has no `token-sense-estimate` call, starts with a short heuristic budget, and the second main call contains a confirmation for the initial budget plus 2 minutes, such as `用户已将时间要求延长为 2m 35s。` (if the same step also has a countdown, the two notices are merged into one message). The `/time-budget` command text itself must not appear as an ordinary chat message.

Remove old `mock*.log` files before every run: the mock appends records, and a stale combined log can make the verifier read calls from an earlier run.

Afterward remove the test profile directory under `$DSH_HOME/profiles/$profile`, the logged test sessions, the `mock*.log`, `run*.stdout.jsonl`, and `run*.stderr.txt` files.
