// Assert the recorded headless run shows Token Sense's budget and countdown.
const assert = require('node:assert/strict')
const fs = require('node:fs')

const [logPath, stdoutPath, modeArg] = process.argv.slice(2)
if (!logPath || !stdoutPath) {
  console.error('usage: node test/e2e/verify.cjs <mock.log> <run.stdout.jsonl> [heuristic|api|ui]')
  process.exit(2)
}
const mode = modeArg ?? 'heuristic'
if (!['heuristic', 'api', 'ui'].includes(mode)) throw new Error(`unknown verification mode: ${mode}`)

function readJsonLines(path) {
  const bytes = fs.readFileSync(path)
  const text = bytes[0] === 0xFF && bytes[1] === 0xFE
    ? bytes.subarray(2).toString('utf16le')
    : (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF ? bytes.subarray(3) : bytes).toString('utf8')
  return text.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
}
const records = readJsonLines(logPath)
const events = readJsonLines(stdoutPath)
const final = events.find(event => event.type === 'final')
assert(final, 'the headless run must emit a final event')
assert.equal(final.text, 'E2E_DONE')
assert.equal(final.reason?.kind, 'completed')

const calls = records.filter(record => record.event === 'call')
const mainCalls = calls.filter(record => record.isMain)
assert.equal(mainCalls.length, 2, 'the mock should receive exactly two main model calls')
const estimateCall = calls.find(record => record.purpose === 'token-sense-estimate')
if (mode === 'api') {
  assert(estimateCall, 'API mode must make one token-sense-estimate call')
  assert(calls.indexOf(estimateCall) < calls.indexOf(mainCalls[0]), 'estimation must precede the first main call')
  assert.equal(estimateCall.model, 'picked-model', 'API mode must use the selected auxiliary model route')
} else {
  assert.equal(estimateCall, undefined, 'the default heuristic mode must not make an API estimation call')
}
assert.equal(mainCalls[0].purpose, null)

const firstBudget = mainCalls[0].messages.filter(message => message.kind === 'token-sense')
assert.equal(firstBudget.length, 1, 'the first main call must include one budget notice')
assert.match(firstBudget[0].text, /^User requirement: Finish this task in /)
if (mode === 'api') {
  assert.match(firstBudget[0].text, /Finish this task in \d+s\./)
} else {
  assert.match(firstBudget[0].text, /Finish this task in \d+/)
}
assert.doesNotMatch(firstBudget[0].text, /used|deadline|estimated|heuristics|time budget: 5m|<system-reminder>|\[token-sense\]/)

const tool = records.find(record => record.event === 'tool-call')
assert(tool, 'the first main call must request a waiting tool call')
assert(['pwsh', 'bash'].includes(tool.tool))
assert.match(tool.args, /6/)

const secondNotices = mainCalls[1].messages.filter(message => message.kind === 'token-sense')
assert(secondNotices.length >= 2, 'the second main call must retain the budget and add a countdown')
const last = secondNotices.at(-1).text
if (mode === 'ui') {
  const initialSeconds = Number(/Finish this task in (\d+)s\./.exec(firstBudget[0].text)?.[1])
  assert(Number.isFinite(initialSeconds), 'UI mode needs a compact initial budget to validate the extension')
  const extendedSeconds = initialSeconds + 120
  const expected = `时间要求延长为 ${Math.floor(extendedSeconds / 60)}m ${String(extendedSeconds % 60).padStart(2, '0')}s。`
  const adjustment = secondNotices.find(message => message.text.includes(expected))
  assert(adjustment, 'UI command mode must inject the budget-adjustment confirmation')
  assert(
    mainCalls[1].messages.every(message => !String(message.text ?? '').includes('/time-budget')),
    'the budget command must not appear as an ordinary chat message',
  )
} else {
  assert.match(last, /User requirement: \d+s left\./)
}

const firstLine = firstBudget[0].text
const lastLine = last
console.log(`E2E verified: final=E2E_DONE, reason=completed, mainCalls=2, mode=${mode}, tool=${tool.tool}`)
console.log('First budget: ' + firstLine)
console.log((mode === 'ui' ? 'Next-step UI confirmation: ' : 'Next-step countdown: ') + lastLine)
