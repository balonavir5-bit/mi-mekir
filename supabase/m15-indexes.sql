-- אינדקסים שמזרזים את החיפוש של שחקן ואת ספירת התשובות כשיש הרבה שחקנים.
-- מריצים פעם אחת ב-Supabase: SQL Editor, מדביקים, Run. בטוח להריץ שוב.
create index if not exists players_game_id_idx on players (game_id, joined_at);
create index if not exists players_token_hash_idx on players (token_hash);
