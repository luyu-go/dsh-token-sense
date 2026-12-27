/**
 * E2E-only plugin: on the second model step, invoke the same Host command the
 * Token Sense Web control calls. It proves the command reaches the engine and
 * its confirmation is injected without becoming an ordinary chat message.
 */

export const name = 'token-sense-e2e-ui-command'
export const inject = ['commands']

export function apply(ctx) {
  let steps = 0
  ctx.on('agent/pre-step', async (payload, next) => {
    steps++
    if (steps === 2) {
      await ctx.commands.execute(payload.agent, '/time-budget extend 2m --lang zh', [], payload.signal)
    }
    return next()
  })
}
