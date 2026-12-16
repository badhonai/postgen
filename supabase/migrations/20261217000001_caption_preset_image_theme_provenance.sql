-- ============================================================
-- PostGen: caption presets, project image theme, prompt provenance
--
-- 1. projects.caption_preset: how agents should size captions for
--    this project. Existing projects get premium_big (the owner
--    has X Premium); the check keeps values to the known presets.
-- 2. projects.image_theme / image_theme_colors: the project's
--    current X visual theme, so agents check and match it before
--    generating an image instead of guessing a style.
-- 3. assets.source_prompt_id: which saved image prompt produced
--    this asset (optional, set on upload or media attach).
--    ON DELETE SET NULL so deleting a prompt never deletes media.
-- RLS is unchanged: projects/assets rows are already owner-scoped.
-- ============================================================

alter table public.projects
  add column if not exists caption_preset text not null default 'premium_big',
  add column if not exists image_theme text,
  add column if not exists image_theme_colors text[] not null default '{}';

alter table public.projects
  drop constraint if exists projects_caption_preset_check;
alter table public.projects
  add constraint projects_caption_preset_check
  check (caption_preset in ('premium_big', 'short', 'thread', 'quote'));

alter table public.assets
  add column if not exists source_prompt_id uuid
    references public.image_prompts (id) on delete set null;

create index if not exists assets_source_prompt_id_idx
  on public.assets (source_prompt_id);
