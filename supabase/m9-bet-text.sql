-- עדכון: ניסוח רשות לכותרת ההימור בכל שאלה (למשל "לכמה מכם יש רק שם אחד?").
-- מריצים פעם אחת ב-Supabase: SQL Editor, ואז Run. בטוח להריץ שוב.
alter table questions add column if not exists bet_text text;
alter table questions drop constraint if exists questions_bet_text_len;
alter table questions add constraint questions_bet_text_len check (bet_text is null or char_length(bet_text) <= 120);
