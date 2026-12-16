import * as agent from '../../../../_lib/agentdb'
import { agentRoute } from '../../../../_lib/route'
import type { Env } from '../../../../_lib/env'

type Ctx = { request: Request; env: Env; params: { id?: string } }

/** POST /api/v1/jobs/:id/claim — pending → running. */
export function onRequestPost(ctx: Ctx): Promise<Response> {
  return agentRoute(ctx.request, ctx.env, async (auth) =>
    Response.json({ job: await agent.claimAgentJob(ctx.env, auth, 'api', ctx.params.id ?? '') }),
  )
}
