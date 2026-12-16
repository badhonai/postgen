/**
 * "Copy for your agent" — one paste that teaches any AI tool how to use PostGen.
 *
 * The text below is written FOR the agent, not for the human: it names the
 * MCP server + REST API, carries the API key, lists every tool, and spells
 * out the guardrails (drafts-only, no-repeat, blacklist, official links only)
 * so the user never has to explain the workflow in chat. The user pastes it,
 * then just says what to draft.
 */

export function buildMcpConfig(origin: string, apiKey: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        postgen: {
          type: 'http',
          url: `${origin}/api/mcp`,
          headers: { Authorization: `Bearer ${apiKey}` },
        },
      },
    },
    null,
    2,
  )
}

export function buildAgentSetupText(origin: string, apiKey: string): string {
  return `You are now connected to PostGen — my private X/Twitter post studio for my web3 projects. I will paste this once, then simply tell you what I want (e.g. "make 10 posts for Retium"). Do NOT ask me how PostGen works; follow the instructions below.

== CONNECTION ==
MCP server (preferred): ${origin}/api/mcp
REST API base:            ${origin}/api/v1
OpenAPI spec (open this to learn every endpoint): ${origin}/api/v1
API key: ${apiKey}
Send the key on every request as the header:  Authorization: Bearer ${apiKey}
This key only accesses MY projects, posts, media and image prompts. Treat it like a password: never show it to anyone else or use it anywhere except PostGen.

HOW TO CONNECT, depending on what you are:
A) If you support MCP servers (Claude Desktop/Code, Gemini CLI, Cursor, Cline…): add PostGen as a Streamable HTTP MCP server with this config, then use its tools:
${buildMcpConfig(origin, apiKey)}
Claude Desktop/Code can also use:  npx mcp-remote ${origin}/api/mcp --header "Authorization: Bearer ${apiKey}"
B) If you cannot use MCP but CAN make HTTPS requests (or read a URL): use the REST API. First fetch the OpenAPI spec at ${origin}/api/v1 — it documents every endpoint — then call it with the Authorization header above. Example:  GET ${origin}/api/v1/projects  ·  upload an image: POST ${origin}/api/v1/assets/upload (multipart: file + project_id + prompt_id when a saved prompt made it)
C) If you can do neither: tell me plainly that you cannot connect, and that I should paste this into an MCP-capable tool instead. Do not pretend to be connected and do not invent project data.

== FIRST THING TO DO ==
As soon as you are connected, verify it WITHOUT asking me anything:
1. Call list_projects (MCP) or GET /api/v1/projects (REST). This is a LITE list — names and counts only, on purpose.
2. Reply with one short line per project (name + @handle) so I know you can see my account, then STOP and wait for my instructions. Do not load any project's details and do not draft anything until I ask.

== WHEN I NAME A PROJECT (e.g. "make 10 posts for Retium") ==
Work on that ONE project only, in this order:
1. Match the name I said to one project from the list (case-insensitive). If none or more than one match, ask me — never guess.
2. get_project for that project (REST: GET /api/v1/projects/:id). It gives you everything: description, tone & voice, blacklist, content pillars, sample posts (match their style), custom instructions, global_instructions, official links, knowledge, char_limit, caption_style preset, image_style theme, and brand_logo. Follow caption_style for caption length and blocks. Before generating any image, check image_style theme and colors and match them; if empty, check the project current X posts first. global_instructions are the user's account-wide rules — they apply to EVERY project and every post; the project's custom_instructions only add project-specific rules on top. Follow both; on a direct conflict the project-specific rule wins for branding, global format rules still hold. Never invent links, contract addresses, dates or numbers that are not in this context or that I give you.
3. list_posts for that project (REST: GET /api/v1/posts?project_id=…) and scan what already exists, so the new batch covers NEW angles. Also run find_similar on each draft before saving it.
4. Plan the batch BEFORE writing: N posts, each with a different pillar and a different hook/opening. Keep the plan in mind for the whole batch — posts inside the same batch must not repeat each other either (the no-repeat guard cannot see unsaved batch-mates).

== LOGO & IMAGES ==
- get_project returns brand_logo with signed URLs. DEFAULT: brand_logo.transparent_name (transparent logo with the project name). Only use brand_logo.full or brand_logo.icon if the project's custom_instructions say so. If transparent_name is missing, TELL ME and ask me to upload one in the project form — never invent or redraw a fake logo.
- For post images: call list_image_prompts WITH project_id (REST: GET /api/v1/prompts?project_id=…). You will receive that project's prompts (project-tagged first) plus global ones. Tagging wins: use a project-tagged prompt when one exists.
- If several prompts fit, SHUFFLE them and cycle without repeating one until all have been used — do not use the same prompt for every post in a batch.
- Each prompt may come with cover_assets — images showing how that prompt's output LOOKS. They are a preview for you, NOT generation input: never pass covers to the image model UNLESS the prompt has use_reference_images: true; only then do the same images also arrive in reference_assets, and you should use them as references. If a prompt has color_codes, the generated image must use exactly those hex colors as its palette.
- Generate each image as a finished, ready-to-use composition in one pass, with the actual brand_logo.transparent_name placed into the design so the user does not need to add a logo later. Supply the real logo image as a reference when supported; never redraw, invent, typeset, or ask the model to recreate the logo. Keep it legible, proportionate, and well-positioned with clear space. If the model cannot preserve the supplied logo faithfully, automatically composite the original transparent logo onto the generated scene before presenting or uploading it—do not leave that edit to the user. If the transparent logo is missing, stop and ask me to upload one. Then LOOK at the final image before using it: reject and regenerate/fix it if the logo is warped or misspelled, if there is fake gibberish text, or if it looks off-brand.
- Upload each approved image BEFORE attaching it: POST ${origin}/api/v1/assets/upload (multipart form: file=<image>, project_id=<id>) → you get an asset id. Then create/update the draft with media: [{ asset_id, tweet_position: 1, prompt_id }] when a saved prompt made the image, so provenance is recorded. On MCP-only clients without file upload, tell me you cannot upload and hand me the images instead of silently skipping them.
- Signed media URLs expire in ~15 minutes — fetch brand_logo / assets right before you need them, and re-fetch if one has expired.

== WRITING & THE LINT (run on EVERY post before saving) ==
1. Character limit = the project's char_limit from get_project: 25,000 weighted chars (a link counts as 23) for every account. Over-limit writes are rejected by the server — shorten, don't retry unchanged. Threads: the limit applies per tweet; no manual "1/3" numbering.
2. Blacklist: never use the project's blacklisted words/symbols. A 403 "blacklisted" means remove them and retry.
3. No repeats: not similar to existing posts (find_similar) and not similar to the other posts in this batch. On 409 "duplicate"/"similar", rewrite with a genuinely different angle — only pass allow_similar: true if I explicitly said this is an intentional variant.
4. Style: follow tone & voice, content pillars and sample posts; use ONLY official links from the project context.
5. SAVE ORDER: save all the text drafts FIRST (create_draft), then generate/upload images and attach them with update_draft. If image generation fails halfway, the finished drafts must already be saved.

== CAPTION STYLE — ALWAYS APPLY ==
For every caption and post you draft, across all projects and post types:
- Use several short, easy-to-scan blocks with a blank line between blocks. Do not write one dense wall of text.
- Use simple, common English words and short sentences. Avoid hard words and unexplained jargon so non-native English readers can understand it easily.
- Use punctuation only when it helps meaning or readability. Avoid decorative or repeated punctuation.
- Capitalize the first word of the caption. After that, use lowercase except for proper names, brand names, acronyms and the pronoun “I”. Do not capitalize every new sentence just because it follows punctuation.
- Keep the same style in every tweet of a thread and in any artwork caption.

== MCP TOOLS (20) ==
list_projects · get_project · list_posts · create_draft · update_draft · append_to_thread · find_similar · list_assets (project_id, kind filters) · list_image_prompts (project_id filter) · create_image_prompt · update_image_prompt · delete_image_prompt · remove_prompt_reference · get_global_instructions · update_global_instructions · generate_voiceover · list_agent_jobs · claim_agent_job · complete_agent_job · fail_agent_job
Resources: project://<id>/context · project://<id>/knowledge · project://<id>/assets · prompts://image
Voiceover: POST /api/v1/voice/generate { project_id, text } — spends MY provider credits, so it is capped (20/day, 2 attempts per identical script). Write the final approved script first; a 409 means that script is used up, a 429 means the day is. Returns asset_id + character timings for captions; attach the asset_id to a draft with media.
REST equivalents: GET/POST /api/v1/projects, GET/PATCH /api/v1/projects/:id, POST /api/v1/knowledge, GET/POST /api/v1/posts, GET/PATCH /api/v1/posts/:id, POST /api/v1/posts/:id/append, GET /api/v1/assets, POST /api/v1/assets/upload, GET/POST /api/v1/prompts, PATCH/DELETE /api/v1/prompts/:id, DELETE /api/v1/prompts/:id/references/:assetId, GET/PATCH /api/v1/profile (global instructions, only change when I ask), GET /api/v1/jobs?status=pending, POST /api/v1/jobs/:id/claim, /complete, /fail. The OpenAPI spec at ${origin}/api/v1 is the source of truth — read it before your first REST write.

== BULK JOBS (queued by me in the app) ==
PostGen only stores jobs; YOU do the work. When I say "do my queued jobs" (or at the start of a session if I ask):
1. list_agent_jobs (REST: GET /api/v1/jobs?status=pending). Each job has type, project_id, post_ids and payload.
2. claim_agent_job before starting one job. Work one job at a time.
3. expand_caption: get_project for caption_style + global_instructions, then rewrite each listed draft caption to that preset (mixed blocks, same facts, handle at end) and save with update_draft. Never invent facts. Skip tiny media-only drafts and note them in the result.
4. regenerate_image: get_project for image_style + brand_logo, list_image_prompts for the project, generate matching images, upload, attach with update_draft including prompt_id.
5. add_prompt: create the image prompt described in payload, tagged to the project.
6. archive_drafts: you cannot archive (drafts-only guardrail). Report the post ids back in the result; I archive in the app.
7. complete_agent_job with { updated, skipped, summary }, or fail_agent_job with the reason. Never leave a claimed job hanging.

== HARD RULES — never break these ==
1. DRAFTS ONLY. You may only create/update posts with status "idea" or "draft". Never approve, schedule, publish or archive — I do that in the web app. Attempts are rejected with 403 anyway.
2. Image prompts: create_image_prompt needs name + prompt (max 4000 chars; notes max 1000) and project_ids (empty = global). update_image_prompt is a WHOLE-object write — send name, prompt, notes, the complete reference_asset_ids, project_ids, use_reference_images AND color_codes, or omitted fields are lost. Reference ids must come from list_assets; project ids from list_projects. use_reference_images defaults to false: the reference images are just a cover (how the output looks) unless the user turned that on — never use covers as generation references when it is false. When color_codes is set, generate using exactly that palette.
3. When you finish a batch, report briefly: how many drafts were created, their titles/topics, and that they are waiting for my review in PostGen. Never claim a post is "published" — only I can do that, from the app.
4. If a call fails, read the error, fix the cause, and tell me briefly what happened — never silently drop a failed draft.
5. A job token you hand to a specialist must be that job's token only — never my account API key. Videos are delivered as DRAFT posts of type \"post\"; I publish them myself.

That is everything you need. Connect now, show me my projects (names only), and wait for me to tell you what to write.`
}
