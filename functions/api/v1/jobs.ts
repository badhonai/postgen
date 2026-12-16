import * as agent from '../../_lib/agentdb'
import { agentRoute } from '../../_lib/route'
import type { Env } from '../../_lib/env'

type Ctx = { request: Request; env: Env }

/** GET /api/v1/jobs — my bulk-action jobs. ?status=pending&project_id=… */
export function onRequestGet(ctx: Ctx): Promise<Response> {
  return agentRoute(ctx.request, ctx.env, async (auth) => {
    const url = new URL(ctx.request.url)
    const jobs = await agent.listAgentJobs(ctx.env, auth.userId, {
      status: url.searchParams.get('status') ?? undefined,
      projectId: url.searchParams.get('project_id') ?? undefined,
    })
    return Response.json({ jobs })
  })
}
