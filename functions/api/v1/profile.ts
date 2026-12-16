import * as agent from '../../_lib/agentdb'
import { agentRoute, readJson } from '../../_lib/route'
import type { Env } from '../../_lib/env'

type Ctx = { request: Request; env: Env }

/** GET /api/v1/profile — the API key owner's profile + global instructions. */
export function onRequestGet(ctx: Ctx): Promise<Response> {
  return agentRoute(ctx.request, ctx.env, async (auth) =>
    Response.json({ profile: await agent.getProfile(ctx.env, auth.userId) }),
  )
}

/** PATCH /api/v1/profile — update global_instructions (owner only, audit logged). */
export function onRequestPatch(ctx: Ctx): Promise<Response> {
  return agentRoute(ctx.request, ctx.env, async (auth) => {
    const body = await readJson(ctx.request)
    const profile = await agent.updateProfile(ctx.env, auth, 'api', {
      globalInstructions: body.global_instructions,
    })
    return Response.json({ profile })
  })
}
