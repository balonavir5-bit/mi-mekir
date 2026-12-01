-- סכמת הנתונים. ראו spec/ARCHITECTURE.md, סעיף 2.
-- מריצים פעם אחת ב-Supabase: SQL Editor, ואז Run.
-- שלוש טבלאות בלבד, לפי סטאק הקורס.

create table if not exists questions (
  id uuid primary key default gen_random_uuid(),
  text text not null check (char_length(text) <= 300),
  type text not null check (type in ('yes_no','knowledge')),
  options jsonb not null default '["כן","לא"]',
  correct_option int,
  bet_ranges jsonb,
  bet_text text check (bet_text is null or char_length(bet_text) <= 120),
  answer_seconds int not null default 15,
  bet_seconds int not null default 15,
  base_points int not null default 1000,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists games (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null unique,
  question_ids jsonb not null default '[]',
  status text not null default 'draft' check (status in ('draft','lobby','live','ended')),
  current_index int not null default 0,
  phase text not null default 'question_ready',
  phase_started_at timestamptz,
  phase_ends_at timestamptz,
  paused_remaining_ms int,
  player_count_at_start int,
  current_round jsonb not null default '{}',
  settings jsonb not null default '{"low_response_threshold":0.5,"animations":true,"demo":false}',
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz
);

create table if not exists players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 24),
  token_hash text not null,
  is_virtual boolean not null default false,
  joined_at timestamptz not null default now(),
  rounds jsonb not null default '{}',
  total_score int not null default 0,
  correct_count int not null default 0,
  total_bet_ms int not null default 0,
  rank int,
  prev_rank int,
  unique (game_id, nickname)
);

-- הרשאות: אין גישה לאנונימיים. רק המנחה המחובר (רמה 1) קורא וכותב.
-- הפונקציה בשרת עוקפת את RLS עם המפתח הסודי.
alter table questions enable row level security;
alter table games enable row level security;
alter table players enable row level security;

-- אחרי יצירת משתמש המנחה ב-Authentication, מחליפים את HOST_USER_ID במזהה שלו ומריצים:
-- create policy host_all_questions on questions for all to authenticated
--   using (auth.uid() = 'HOST_USER_ID') with check (auth.uid() = 'HOST_USER_ID');
-- create policy host_all_games on games for all to authenticated
--   using (auth.uid() = 'HOST_USER_ID') with check (auth.uid() = 'HOST_USER_ID');
-- create policy host_all_players on players for all to authenticated
--   using (auth.uid() = 'HOST_USER_ID') with check (auth.uid() = 'HOST_USER_ID');
-- הרשאות גישה לטבלאות עבור המפתח הסודי (service_role) ולמנחה המחובר (authenticated).
-- בפרויקטים חדשים של Supabase הן לא תמיד ניתנות אוטומטית.
-- בטוח להריץ שוב ושוב.
grant usage on schema public to service_role, authenticated;
grant all on table public.questions, public.games, public.players to service_role;
grant select, insert, update, delete on table public.questions, public.games, public.players to authenticated;
-- אנונימיים: אין גישה בכלל.
revoke all on table public.questions, public.games, public.players from anon;
