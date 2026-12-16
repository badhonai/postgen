import * as agent from '../../../../../_lib/agentdb'
import { agentRoute } from '../../../../../_lib/route'
import type { Env } from '../../../../../_lib/env'

type Ctx = { request: Request; env: Env; params: { id?: string; assetId?: string } }

/** DELETE /api/v1/prompts/:id/references/:assetId — drop one reference image. */
export function onRequestDelete(ctx: Ctx): Promise<Response> {
  return agentRoute(ctx.request, ctx.env, async (auth) => {
    const prompt = await agent.removeImagePromptReference(
      ctx.env,
      auth,
      'api',
      ctx.params.id ?? '',
      ctx.params.assetId ?? '',
    )
    return Response.json({ image_prompt: prompt })
  })
}
