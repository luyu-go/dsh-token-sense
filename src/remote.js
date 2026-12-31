/** Live Web status channel for the current and next-task time budgets. */

export const REMOTE_NAMESPACE = 'dsh-token-sense'

function serviceOf(ctx, name) {
  try {
    if (typeof ctx.get === 'function') return ctx.get(name) ?? undefined
  } catch {
    // The service may be absent or hidden from this context.
  }
  return undefined
}

function providerOf(ctx) {
  try {
    if (typeof ctx.provide === 'function') {
      return (name, value) => ctx.provide(name, value)
    }
  } catch {
    // Try the reflect facade below.
  }
  try {
    const reflect = ctx.reflect
    if (reflect && typeof reflect.provide === 'function') {
      return (name, value) => reflect.provide(name, value)
    }
  } catch {
    // No provider API in this composition.
  }
  return undefined
}

const ANY_SCHEMA = Object.freeze({
  parse(value) {
    return value
  },
})

function argsCodec() {
  return {
    mode: 'strict',
    typeSymbol: `${REMOTE_NAMESPACE}/args/status`,
    create: () => ANY_SCHEMA,
  }
}

function resultCodec() {
  return {
    mode: 'strict',
    typeSymbol: `${REMOTE_NAMESPACE}/result/status`,
    create: () => ANY_SCHEMA,
    encode: value => value,
  }
}

export function buildContribution() {
  return {
    package: REMOTE_NAMESPACE,
    face: 'host',
    schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations: [{
      id: `${REMOTE_NAMESPACE}#${REMOTE_NAMESPACE}/status`,
      service: REMOTE_NAMESPACE,
      namespace: REMOTE_NAMESPACE,
      method: 'status',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'args', wire: 'args', source: 'json', codec: argsCodec() }],
      result: resultCodec(),
      sourceLocation: { file: 'src/remote.js', line: 1, column: 1 },
    }],
  }
}

/**
 * Expose a read-only, JSON-safe status endpoint to the Web control. The channel
 * is optional; callers keep using the /time-budget command when it is absent.
 * @param {object} ctx Host plugin context.
 * @param {import('./engine.js').TaskSenseEngine} engine budget engine.
 * @param {() => number} now clock.
 * @returns {boolean} whether the native Remote face was installed.
 */
export function registerLiveStatus(ctx, engine, now = Date.now) {
  const typert = serviceOf(ctx, 'typert')
  if (typert === undefined || typert === null || typeof typert.register !== 'function') return false
  const provider = providerOf(ctx)
  if (provider === undefined) return false
  const receiver = {
    status(args) {
      const key = args && typeof args.sessionId === 'string' ? args.sessionId : ''
      if (key === '') return null
      return engine.snapshotState(key, now())
    },
  }
  receiver.typertRemote = Object.freeze({
    service: receiver,
    serviceKey: REMOTE_NAMESPACE,
    namespace: REMOTE_NAMESPACE,
  })
  try {
    provider(REMOTE_NAMESPACE, receiver)
    typert.register(buildContribution())
    return true
  } catch (error) {
    try {
      ctx.logger?.warn?.('token-sense: live status channel unavailable; the UI will fall back to commands.', error)
    } catch {
      // Logging must not block the Host plugin.
    }
    return false
  }
}

export const STATUS_ROUTE = '/dsh-token-sense/status'

/**
 * Read-only HTTP status endpoint for the Web control. Unlike the slash command
 * path, a plain GET never creates command/run or command/done session records,
 * so one-second polling cannot pollute the conversation history or displace the
 * composer control. Admission is handled by WebServer's default `required` policy.
 * @param {object} ctx Host plugin context.
 * @param {import('./engine.js').TaskSenseEngine} engine budget engine.
 * @param {() => number} now clock.
 * @returns {boolean} whether the route was installed.
 */
export function registerStatusRoute(ctx, engine, now = Date.now) {
  const handler = (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      res.end(JSON.stringify(body))
    }
    if (req?.method !== 'GET' && req?.method !== 'HEAD') {
      res.setHeader?.('allow', 'GET, HEAD')
      send(405, { ok: false, error: 'method-not-allowed' })
      return
    }
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const sessionId = url.searchParams.get('sessionId') ?? ''
      if (sessionId === '') {
        send(200, { ok: true, value: null })
        return
      }
      send(200, { ok: true, value: engine.snapshotState(sessionId, now()) })
    } catch (error) {
      send(500, { ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }
  const mount = (webServer, scope = ctx) => {
    if (webServer === undefined || webServer === null || typeof webServer.register !== 'function') return false
    try {
      const register = () => webServer.register({ kind: 'exact', path: STATUS_ROUTE, handler })
      if (typeof scope.effect === 'function') scope.effect(register, 'token-sense: read-only status route')
      else register()
      return true
    } catch (error) {
      try {
        ctx.logger?.warn?.('token-sense: read-only status route unavailable.', error)
      } catch {
        // Logging must not block the Host plugin.
      }
      return false
    }
  }
  // Cordis requires declaring the optional webServer service through inject;
  // reading ctx.webServer directly fails plugin activation.
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['webServer'], (scope) => {
        mount(scope?.webServer, scope)
      })
      return true
    } catch (error) {
      try {
        ctx.logger?.warn?.('token-sense: read-only status route unavailable.', error)
      } catch {
        // Logging must not block the Host plugin.
      }
      return false
    }
  }
  let webServer
  try {
    webServer = typeof ctx.get === 'function' ? ctx.get('webServer') : undefined
  } catch (error) {
    webServer = undefined
  }
  return mount(webServer)
}
