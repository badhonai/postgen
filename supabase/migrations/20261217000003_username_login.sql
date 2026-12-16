-- Username login: optional unique username per profile.
-- Stored lowercase; format enforced here and in the app.
alter table public.profiles add column if not exists username text;

do $$ begin
  alter table public.profiles
    add constraint profiles_username_format
    check (username is null or username ~ '^[a-z0-9][a-z0-9_.-]{2,29}$');
exception when duplicate_object then null;
end $$;

create unique index if not exists profiles_username_unique
  on public.profiles (lower(username))
  where username is not null;
