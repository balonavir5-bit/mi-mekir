# הקמה: Milestone 1, Walking Skeleton

שלושה חשבונות חינמיים. אחרי ההקמה הכל רץ מעצמו.

## 1. GitHub: הקוד והאתר
1. ריפו ציבורי חדש, למשל `mi-mekir-et-hakahal`.
2. מעלים את כל התיקייה `game` לשורש הריפו, בענף `main`.
3. Settings ← Pages ← Source: `main`, תיקייה `/ (root)`.
4. כתובת האתר תהיה בערך `https://USERNAME.github.io/mi-mekir-et-hakahal/`.

## 2. Supabase: הנתונים וזמן האמת
1. פרויקט חדש ב-supabase.com (Free).
2. SQL Editor ← מדביקים את `supabase/schema.sql` ← Run.
3. Project Settings ← API: מעתיקים את **Project URL** ואת **Publishable key** אל `js/config.js`.
4. מאותו מסך מעתיקים גם את **Secret key**. **לא** לקוד, רק ל-Vercel בשלב הבא.

## 3. Vercel: הפונקציה
1. ב-vercel.com: Add New ← Project ← בוחרים את אותו ריפו.
2. Environment Variables:
   - `SUPABASE_URL` = ה-Project URL
   - `SUPABASE_SECRET_KEY` = ה-Secret key
   - `ALLOWED_ORIGIN` = `https://USERNAME.github.io` (בלי לוכסן בסוף ובלי שם הריפו)
3. Deploy. הכתובת תהיה בערך `https://PROJECT.vercel.app`.
4. ב-`js/config.js` מעדכנים את `API_URL` ל-`https://PROJECT.vercel.app/api/game`, ודוחפים ל-main.

## בדיקת סיום (Definition of Done)
- `index.html`, `screen.html` ו-`host.html` נטענים מכתובת GitHub Pages, בעברית מימין לשמאל.
- בכל דף מופיע "השרת עונה" ו"מחובר לזמן אמת".
- לחיצה על "שלח הודעת בדיקה" ב-host מציגה את ההודעה במסך הקהל ובטלפון, תוך פחות משתי שניות.
- קריאה לפונקציה מאתר אחר נחסמת (`origin_not_allowed`).
- בקוד שבריפו אין Secret key ואין מפתח של Gemini.
