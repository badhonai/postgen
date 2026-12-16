-- ============================================================
-- PostGen: agent job queue for bulk actions
--
-- PostGen stores the job, a connected agent does the work.
-- The owner selects drafts in the web app and creates a job
-- (expand captions, regenerate images, add a prompt, archive).
-- An agent lists pending jobs, claims one, does the work through
-- the normal draft APIs (drafts only guardrails unchanged), then
-- marks it complete or failed. Nothing here lets an agent approve,
-- publish or archive directly: archive_drafts jobs are completed
-- by the agent reporting back, the owner archives in the app, or
-- the owner uses the direct archive button in the UI.
-- ============================================================

create table if not exists public.agent_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null
    check (type in ('expand_caption', 'regenerate_image', 'add_prompt', 'archive_drafts')),
  status text not null default 'pending'
    check (status in ('pending', 'running', 'done', 'failed', 'cancelled')),
  project_id uuid references public.projects (id) on delete set null,
  post_ids uuid[] not null default '{}',
  payload jsonb not null default '{}'::jsonb,
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  claimed_at timestamptz,
  completed_at timestamptz
);

create index if not exists agent_jobs_user_status_idx
  on public.agent_jobs (user_id, status, created_at desc);
create index if not exists agent_jobs_project_idx
  on public.agent_jobs (project_id, created_at desc);

alter table public.agent_jobs enable row level security;

drop policy if exists "agent_jobs_own_all" on public.agent_jobs;
create policy "agent_jobs_own_all" on public.agent_jobs
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop trigger if exists set_updated_at on public.agent_jobs;
create trigger set_updated_at before update on public.agent_jobs
  for each row execute function public.set_updated_at();
