// אותו משחק מלא עם 6 שחקנים, אבל מול השרת האמיתי (Vercel + Supabase).
// יוצר 3 שאלות בדיקה ומשחק בדיקה, ומוחק אותם בסוף. לא נוגע במשחקים ובשאלות שלכם.
//
// הפעלה מתיקיית המשחק:  node tests/run-live.mjs
// הסקריפט ישאל את האימייל והסיסמה של המנחה.
// עם אנטי-וירוס שבודק חיבורים (למשל ESET): node --use-system-ca tests/run-live.mjs

import { hostLogin } from "./login.mjs";
import { CONFIG } from "../js/config.js";
import { createRunner, part } from "./runner.mjs";
import { fullGame } from "./scenario.mjs";

const accessToken = await hostLogin(CONFIG);

async function call(action, data = {}, { host = false } = {}) {
  try {
    const r = await fetch(CONFIG.API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(host ? { Authorization: `Bearer ${accessToken}` } : {}) },
      body: JSON.stringify({ action, ...data }),
    });
    return { ...(await r.json()), _status: r.status };
  } catch (e) {
    return { ok: false, error: "network", detail: String(e) };
  }
}

async function lock(code) {
  const r = await call("host_lock", { code, force: true }, { host: true });
  if (!r.locked) throw new Error(`lock failed: ${JSON.stringify(r)}`);
}

const created = [];
const env = { local: false, call, lock, created };
const t = createRunner();

console.log(`בדיקה מול השרת האמיתי: ${CONFIG.API_URL}`);

await part(t, "השרת עונה", async () => {
  t.eq((await call("ping")).ok, true, "השרת עונה");
  t.eq((await call("host_questions")).error, "auth_required", "פעולת מנחה בלי כניסה נחסמת");
  t.eq((await call("host_questions", {}, { host: true })).ok, true, "הכניסה של המנחה עובדת");
});

await fullGame(t, env);

// ניקוי: מוחקים את משחק הבדיקה ואת שאלות הבדיקה
await part(t, "ניקוי נתוני הבדיקה", async () => {
  for (const g of created) {
    await call("host_end", { code: g.code }, { host: true });
    t.eq((await call("host_game_delete", { code: g.code }, { host: true })).ok, true, "משחק הבדיקה נמחק");
    for (const id of g.qids) await call("host_question_delete", { id }, { host: true });
  }
  const left = (await call("host_questions", {}, { host: true })).questions || [];
  t.eq(left.filter((q) => q.text.startsWith("🧪")).length, 0, "שאלות הבדיקה נמחקו מהמאגר");
});

process.exit(t.summary() ? 1 : 0);
