/**
 * E2E-only DSH LLM adapter used to drive Token Sense through a real headless
 * Host without network access. It is not part of the shipped bundle.
 */

import fs from 'node:fs'

export const name = 'token-sense-e2e-mock'
export const inject = ['llm']

function log(path, record) {
  if (path) fs.appendFileSync(path, `${JSON.stringify(record)}\n`, 'utf8')
}

async function* textChunks(text) {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

async function* toolCallChunks(toolName, args) {
  const id = 'call_token_sense_e2e'
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id, name: toolName, argumentsDelta: args }
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: toolName, arguments: args } }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

function messageTexts(messages) {
  const result = []
  for (const message of messages ?? []) {
    if (!Array.isArray(message?.content)) continue
    const text = message.content
      .filter(block => block?.type === 'text' && typeof block.text === 'string')
      .map(block => block.text)
      .join('\n')
    if (text) result.push({ role: message.role, kind: message.source?.kind, text })
  }
  return result
}

export function apply(ctx) {
  const logPath = process.env.TOKEN_SENSE_E2E_LOG
  let mainCalls = 0

  const adapter = {
    providerInfo(provider) {
      return { id: provider, name: 'Token Sense E2E mock' }
    },
    providerRetryPolicy() {
      return undefined
    },
    imageRequestPricing() {
      return undefined
    },
    imageRequestTarget(_provider, _model, image) {
      return { width: image.width, height: image.height, maxImageBytes: image.bytes, imageTargetBytes: image.bytes }
    },
    async listModels() {
      return []
    },
    async resolveModel(provider, model) {
      return { provider, id: model, name: 'Token Sense E2E mock model' }
    },
    async prepareCall(provider, model) {
      return {
        model: await adapter.resolveModel(provider, model),
        stream: options => adapter.stream(options),
      }
    },
    async *stream(options) {
      const isMain = options.purpose === undefined && Array.isArray(options.tools) && options.tools.length > 0
      log(logPath, {
        event: 'call',
        purpose: options.purpose ?? null,
        isMain,
        model: options.model,
        maxTokens: options.maxTokens ?? null,
        tools: (options.tools ?? []).map(tool => tool.name),
        system: options.system ?? null,
        messages: messageTexts(options.messages),
      })
      if (options.signal?.aborted) return

      if (options.purpose === 'token-sense-estimate') {
        yield* textChunks('{"seconds": 30, "confidence": "high", "reason": "Mock estimate for the end-to-end test."}')
        return
      }
      if (!isMain) {
        yield* textChunks('OK')
        return
      }

      mainCalls++
      if (mainCalls === 1) {
        const tools = options.tools ?? []
        const tool = tools.find(item => item.name === 'pwsh')
          ?? tools.find(item => item.name === 'bash')
          ?? tools[0]
        if (tool === undefined) {
          yield* textChunks('NO_TOOL_AVAILABLE')
          return
        }
        const args = tool.name === 'pwsh'
          ? JSON.stringify({ command: "Start-Sleep -Seconds 6; Write-Output 'token-sense-e2e-slept'" })
          : JSON.stringify({ command: 'sleep 6; echo token-sense-e2e-slept' })
        log(logPath, { event: 'tool-call', tool: tool.name, args })
        yield* toolCallChunks(tool.name, args)
        return
      }
      log(logPath, { event: 'final-main-call', mainCalls })
      yield* textChunks('E2E_DONE')
    },
  }

  ctx.effect(() => ctx.llm.registerAdapter(['token-sense-test'], adapter))
}
