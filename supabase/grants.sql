-- הרשאות גישה לטבלאות עבור המפתח הסודי (service_role) ולמנחה המחובר (authenticated).
-- בפרויקטים חדשים של Supabase הן לא תמיד ניתנות אוטומטית.
-- בטוח להריץ שוב ושוב.
grant usage on schema public to service_role, authenticated;
grant all on table public.questions, public.games, public.players to service_role;
grant select, insert, update, delete on table public.questions, public.games, public.players to authenticated;
-- אנונימיים: אין גישה בכלל.
revoke all on table public.questions, public.games, public.players from anon;
