// כניסת מנחה לבדיקות שרצות מול האתר האמיתי (run-live.mjs, load-test.mjs).
// אם הכניסה נכשלת, מדפיסים את הסיבה האמיתית: סיסמה שגויה, בעיית רשת, או אנטי-וירוס שחוסם.

import { createInterface } from "node:readline/promises";

async function ask(q) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = await rl.question(q);
  rl.close();
  return a;
}

// מנקה רווחים ומרכאות שנכנסים בטעות, למשל ב-Windows: set HOST_EMAIL=a@b.com && ...
const clean = (s) => String(s ?? "").trim().replace(/^["']|["']$/g, "");

const CERT_CODES = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|DEPTH_ZERO/;

export async function hostLogin(CONFIG) {
  const email = clean(process.env.HOST_EMAIL || await ask("אימייל של המנחה: "));
  const password = clean(process.env.HOST_PASSWORD || await ask("סיסמה: "));
  console.log(`נכנסים עם ${email} (סיסמה באורך ${password.length} תווים)…`);

  let res, body;
  try {
    res = await fetch(`${CONFIG.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: CONFIG.SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    body = await res.json().catch(() => ({}));
  } catch (e) {
    const code = e?.cause?.code || e?.code || "";
    const msg = e?.cause?.message || e?.message || String(e);
    console.log(`\n❌ אין חיבור ל-Supabase. זו לא בעיה של הסיסמה.\n   פרטים: ${code} ${msg}`);
    if (CERT_CODES.test(code + " " + msg)) {
      console.log(`
   הסיבה כמעט בוודאות: האנטי-וירוס (למשל ESET) בודק חיבורים מאובטחים, ו-Node לא מכיר את האישור שלו.
   הפתרון: מריצים עם התוספת --use-system-ca, כך:
       node --use-system-ca tests/load-test.mjs
   (או npm run test:load, שכבר כולל אותה).
   אם עדיין לא עובד: ב-ESET ← Setup ← Network protection ← SSL/TLS, מוסיפים את node.exe לרשימת היישומים שלא נסרקים.`);
    } else {
      console.log("   בדקו שיש אינטרנט, ושחומת האש או האנטי-וירוס לא חוסמים את node.exe.");
    }
    process.exit(2);
  }

  if (res.ok && body.access_token) return body.access_token;

  const why = body.error_description || body.msg || body.message || body.error || body.error_code || "";
  console.log(`\n❌ Supabase דחה את הכניסה (HTTP ${res.status}): ${why}`);
  if (res.status === 400 && /invalid/i.test(why)) {
    console.log("   האימייל או הסיסמה לא תואמים. בדקו שאין רווח בהתחלה או בסוף, ושהמקלדת באנגלית.");
    console.log("   ב-Windows עדיף לא להשתמש ב-set, אלא להריץ בלי משתנים ולהקליד כשהסקריפט שואל.");
  } else if (res.status === 401 || res.status === 403) {
    console.log("   המפתח הציבורי ב-js/config.js לא מתאים לפרויקט ב-Supabase.");
  } else if (res.status === 429) {
    console.log("   יותר מדי ניסיונות כניסה. מחכים כמה דקות ומנסים שוב.");
  }
  process.exit(2);
}
