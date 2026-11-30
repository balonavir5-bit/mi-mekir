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

# Milestone 5: כניסת מנחה

הקונסולה דורשת כניסה עם אימייל וסיסמה. מגדירים פעם אחת:

1. **Supabase ← Authentication ← Users ← Add user ← Create new user.** כותבים אימייל וסיסמה, ומסמנים Auto Confirm User.
2. לוחצים על המשתמש החדש ומעתיקים את ה-**User UID**.
3. **Supabase ← Authentication ← Sign In / Providers:** מכבים את Allow new users to sign up, כדי שאף אחד אחר לא יוכל להירשם.
4. **Vercel ← Settings ← Environment Variables:** מוסיפים `HOST_USER_ID` = ה-User UID, ושומרים.
5. מעלים את הקוד החדש ל-GitHub. Vercel בונה מחדש לבד, עם המשתנה החדש.

הסיסמה נשמרת רק ב-Supabase. היא לא נכנסת לקוד ולא ל-Vercel.
לפעולות הניהול נשלח מהדפדפן רק טוקן כניסה זמני, והפונקציה בודקת אותו מול Supabase בכל קריאה.
הדפדפן לא ניגש לטבלאות ישירות. הכל עובר דרך הפונקציה.

## מהירות: אותו אזור ל-Vercel ול-Supabase
כל לחיצה של המנחה עוברת מ-Vercel ל-Supabase כמה פעמים. אם הם בשני צדי העולם, כל מעבר מוסיף עיכוב.
1. Supabase ← Project Settings ← General: רואים את ה-Region, למשל `eu-central-1 (Frankfurt)`.
2. Vercel ← הפרויקט ← Settings ← Functions ← Function Region: בוחרים את האזור הקרוב ביותר (Frankfurt = `fra1`), ושומרים.
3. Deployments ← Redeploy.

# Milestone 7

## חומר לשיחה (Gemini)
1. נכנסים ל-https://aistudio.google.com ← Get API key ← Create API key (חינמי).
2. Vercel ← Settings ← Environment Variables: מוסיפים `GEMINI_API_KEY` עם המפתח. **לא** לקוד.
3. Deployments ← Redeploy.
4. בקונסולה: לשונית Demo ← "הרץ בדיקה". היעד: 8/10 לפחות. רושמים את התוצאה ב-`ai-tests.md`.
בלי המפתח המשחק עובד כרגיל, והקונסולה מציגה מספרים בלבד.

## n8n: מחיקה יומית
1. ב-n8n: Workflows ← Import from File ← `n8n/delete-old-games.json`.
2. בצומת "מחיקה ב-Supabase" ← Credential ← Create new ← Header Auth: Name = `apikey`, Value = ה-Secret key של Supabase.
3. Save ← Active.
נמחקים רק משחקים שהופעלו (לא הספרייה) ושהסתיימו לפני יותר משבוע, או שנפתחו לפני יותר משבוע ולא הסתיימו. השחקנים נמחקים איתם. מאגר השאלות לא נמחק.

בדיקה: מריצים ב-Supabase SQL Editor
`insert into games (name, code, status, ended_at) values ('בדיקת מחיקה', '999999', 'ended', now() - interval '8 days');`
ואז ב-n8n לוחצים Execute workflow. המשחק "בדיקת מחיקה" צריך להופיע בתוצאה ולהיעלם מהטבלה.
