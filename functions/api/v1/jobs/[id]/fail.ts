import * as agent from '../../../../_lib/agentdb'
import { agentRoute, readJson } from '../../../../_lib/route'
import type { Env } from '../../../../_lib/env'

type Ctx = { request: Request; env: Env; params: { id?: string } }

/** POST /api/v1/jobs/:id/fail { error } — running → failed. */
export function onRequestPost(ctx: Ctx): Promise<Response> {
  return agentRoute(ctx.request, ctx.env, async (auth) => {
    const body: Record<string, unknown> = await readJson(ctx.request).catch(() => ({}))
    return Response.json({
      job: await agent.failAgentJob(ctx.env, auth, 'api', ctx.params.id ?? '', body.error),
    })
  })
}
