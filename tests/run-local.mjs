// בדיקות אוטומטיות על שרת מדומה. לא צריך אינטרנט, סיסמה או מפתחות, ולא נוגעים במשחק האמיתי.
// הפעלה מתיקיית המשחק:  node tests/run-local.mjs

import { createFakeSupabase, FAKE_URL, HOST_ID, HOST_TOKEN } from "./fake-supabase.mjs";
import { createRunner, part } from "./runner.mjs";
import { fullGame } from "./scenario.mjs";

const fake = createFakeSupabase();
globalThis.fetch = fake.fetch;
const ORIGIN = "https://my-game.example";
Object.assign(process.env, {
  SUPABASE_URL: FAKE_URL, SUPABASE_SECRET_KEY: "sb_secret_test", ALLOWED_ORIGIN: ORIGIN, HOST_USER_ID: HOST_ID,
});
delete process.env.GEMINI_API_KEY;

const api = await import("../api/game.js");
const handler = api.default;

// קריאה לפונקציה כמו ש-Vercel קורא לה
async function call(action, data = {}, { host = false, token, origin, method = "POST" } = {}) {
  const headers = {};
  if (host) headers.authorization = `Bearer ${HOST_TOKEN}`;
  if (token) headers.authorization = `Bearer ${token}`;
  if (origin) headers.origin = origin;
  let body;
  const res = {
    statusCode: 200,
    setHeader() {},
    status(c) { this.statusCode = c; return this; },
    json(b) { body = b; return this; },
    end() { return this; },
  };
  await handler({ method, headers, body: { action, ...data } }, res);
  return { ...(body || {}), _status: res.statusCode };
}

const gameRow = (code) => fake.tables.games.find((g) => g.code === code);
function expire(code) {
  gameRow(code).phase_ends_at = new Date(Date.now() - 1000).toISOString();
}
async function lock(code) {
  expire(code);
  const r = await call("host_lock", { code }); // בלי מנחה: כמו טלפון שהטיימר שלו הגיע ל-0
  if (!r.locked) throw new Error(`lock failed: ${JSON.stringify(r)}`);
}

const env = { local: true, call, expire, lock };
const t = createRunner();
const host = { host: true };
const q = (text, extra = {}) => ({ text, type: "yes_no", ...extra });

console.log("בדיקות אוטומטיות על שרת מדומה");

// ---------- חישובים ----------
await part(t, "טווחי הימור לפי מספר שחקנים", async () => {
  const fmt = (rs) => rs.map((r) => (r.min === r.max ? `${r.min}` : `${r.min}–${r.max}`)).join(" · ");
  const expected = { 1: "0 · 1", 2: "0 · 1 · 2", 3: "0 · 1 · 2 · 3", 4: "0–1 · 2 · 3 · 4", 6: "0–1 · 2–3 · 4–5 · 6", 10: "0–2 · 3–5 · 6–8 · 9–10", 20: "0–5 · 6–10 · 11–15 · 16–20", 50: "0–12 · 13–25 · 26–38 · 39–50" };
  for (const [n, s] of Object.entries(expected)) t.eq(fmt(api.autoRanges(Number(n))), s, `${n} שחקנים: ${s}`);
  let allGood = true;
  for (let n = 1; n <= 50; n++) {
    const rs = api.autoRanges(n);
    let next = 0;
    for (const r of rs) { if (r.min !== next || r.max < r.min) allGood = false; next = r.max + 1; }
    if (next !== n + 1 || rs.length > 4) allGood = false;
  }
  t.ok(allGood, "לכל מספר שחקנים מ-1 עד 50: הטווחים מכסים בדיוק 0 עד המספר, בלי חפיפה, עד 4 טווחים");
  const manual = [{ min: 0, max: 2 }, { min: 3, max: 4 }, { min: 5, max: 6 }, { min: 7, max: null }];
  t.eq(api.roundRanges({ bet_ranges: manual }, 8), manual, "טווחים ידניים נשמרים כשכולם אפשריים");
  t.eq(api.roundRanges({ bet_ranges: manual }, 5), api.autoRanges(5), "טווחים ידניים שאי אפשר להגיע אליהם מוחלפים באוטומטיים");
});

await part(t, "בונוס מהירות", async () => {
  const table = [[0, 500], [1999, 500], [2000, 400], [4999, 400], [5000, 300], [8000, 200], [11000, 100], [13000, 0], [15000, 0]];
  for (const [ms, pts] of table) t.eq(api.speedBonus(ms, 15), pts, `הימור אחרי ${ms / 1000} שניות (מתוך 15) = ${pts}`);
  t.eq(api.speedBonus(4000, 30), 400, "בזמן הימור של 30 שניות, 4 שניות נחשבות כמו 2");
});

await part(t, "דירוג ושוויון", async () => {
  const ranked = api.rankPlayers([
    { id: "a", total_score: 1500, correct_count: 1, total_bet_ms: 3000 },
    { id: "b", total_score: 3000, correct_count: 2, total_bet_ms: 9000 },
    { id: "c", total_score: 1500, correct_count: 1, total_bet_ms: 3000 },
    { id: "d", total_score: 1500, correct_count: 1, total_bet_ms: 1000 },
  ]);
  t.eq(ranked.map((p) => `${p.id}${p.rank}`), ["b1", "d2", "a3", "c3"], "ניקוד, ואז מהירות. שוויון מלא = אותו מקום");
});

await part(t, "סינון 'חומר לשיחה' (AI)", async () => {
  const input = { players: 12, truth: 4, winners: 6 };
  t.ok(api.validateLines({ lines: ["4 ענו כן מתוך 12", "6 צדקו!"] }, input), "שורות עם מספרים מהקלט עוברות");
  t.eq(api.validateLines({ lines: ["7 ענו כן", "6 צדקו"] }, input), null, "מספר מומצא נזרק");
  t.eq(api.validateLines({ lines: ["50% צדקו", "6 צדקו"] }, input), null, "אחוזים נזרקים");
  t.eq(api.validateLines({ lines: ["דנה צדקה", "6 צדקו"] }, input, ["דנה"]), null, "שורה עם כינוי של שחקן נזרקת");
});

// ---------- אבטחה ----------
await part(t, "אבטחה והרשאות", async () => {
  t.eq((await call("host_questions")).error, "auth_required", "פעולת מנחה בלי כניסה נחסמת");
  t.eq((await call("host_questions", {}, { token: "מזויף" })).error, "auth_required", "פעולת מנחה עם טוקן מזויף נחסמת");
  t.eq((await call("host_lock", { code: "123456", force: true })).error, "auth_required", "נעילה כפויה דורשת מנחה");
  t.eq((await call("ping", {}, { origin: "https://evil.example" })).error, "origin_not_allowed", "קריאה מאתר אחר נחסמת");
  t.eq((await call("ping", {}, { origin: ORIGIN })).ok, true, "קריאה מאתר המשחק עוברת");
  t.eq((await call("drop_tables")).error, "unknown_action", "פעולה לא מוכרת נדחית");
  t.eq((await call("ping", {}, { method: "GET" }))._status, 405, "רק POST מותר");
  t.eq((await call("ping", { pad: "x".repeat(9000) })).error, "too_large", "בקשה ענקית נדחית");
});

// ---------- מאגר שאלות ----------
await part(t, "בדיקת שאלות לפני שמירה", async () => {
  const bad = async (question, code, label) => t.eq((await call("host_question_save", { question }, host)).error, code, label);
  await bad(q(""), "question_text_empty", "שאלה ריקה נדחית");
  await bad(q("א", { answer_seconds: 3 }), "question_seconds_bad", "זמן תשובה 3 שניות נדחה");
  await bad(q("א", { bet_seconds: 90 }), "question_seconds_bad", "זמן הימור 90 שניות נדחה");
  await bad(q("א", { base_points: 50 }), "question_points_bad", "ניקוד 50 נדחה");
  await bad({ text: "א", type: "knowledge", options: ["רק אחת"], correct_option: 0 }, "question_options_bad", "שאלת ידע עם תשובה אחת נדחית");
  await bad({ text: "א", type: "knowledge", options: ["1", "2"], correct_option: 5 }, "question_correct_bad", "תשובה נכונה שלא קיימת נדחית");
  await bad(q("א", { bet_ranges: [{ min: 0, max: 2 }, { min: 4, max: 5 }, { min: 6, max: 7 }, { min: 8, max: null }] }), "question_ranges_bad", "טווחים עם חור נדחים");
  const ok = await call("host_question_save", { question: q("<b>שאלה</b>   עם   רווחים", { bet_text: "ניסוח" }) }, host);
  t.eq([ok.question?.text, ok.question?.options, ok.question?.bet_text], ["b שאלה /b עם רווחים", ["כן", "לא"], "ניסוח"], "תגיות HTML ורווחים כפולים מנוקים, כן/לא נקבעים לבד");
  const s1 = await call("host_seed_samples", {}, host);
  const s2 = await call("host_seed_samples", {}, host);
  t.eq([s1.added, s2.added], [10, 0], "10 שאלות דוגמה נוספות פעם אחת בלבד");
});

// ---------- המשחק המלא ----------
const ctx = await fullGame(t, env);

await part(t, "הודעות בזמן אמת", async () => {
  const mine = fake.broadcasts.filter((b) => b.topic === `game:${ctx.code}`);
  const staff = fake.broadcasts.filter((b) => b.topic === `game:${ctx.code}:staff`);
  const joins = staff.filter((b) => b.event === "player_joined");
  t.eq(mine.filter((b) => ["counts", "player_joined", "player_avatar"].includes(b.event)).length, 0, "מונים, הצטרפות ודמויות לא נשלחים לטלפונים (רק לערוץ של המסך והקונסולה)");
  t.ok(staff.filter((b) => b.event === "counts").length >= 20, "המונים נשלחים לערוץ של המסך והקונסולה");
  t.eq(joins.map((b) => b.payload.count), [1, 2, 3, 4, 5, 6], "כל הצטרפות נשלחה למסך עם המונה הנכון");
  t.eq(mine.filter((b) => b.event === "game_started").length, 1, "הודעת 'המשחק התחיל' נשלחה פעם אחת");
  t.ok(mine.filter((b) => b.event === "state").length >= 20, "כל מעבר שלב נשלח למסכים");
  const leak = mine.filter((b) => b.event === "state" && ["answering", "answering_ended", "betting", "betting_ended"].includes(b.payload.phase) && (b.payload.truth !== undefined || b.payload.correct_option !== undefined));
  t.eq(leak.length, 0, "לפני החשיפה אף הודעה לא כוללת את האמת או את התשובה הנכונה");
});

await part(t, "שאלה שנמצאת במשחק פתוח לא נמחקת", async () => {
  const g = await call("host_create_game", { name: "פתוח", question_ids: ctx.qids.slice(0, 1) }, host);
  t.eq((await call("host_question_delete", { id: ctx.qids[0] }, host)).error, "question_in_use", "מחיקה נחסמת");
  await call("host_end", { code: g.code }, host);
});

await part(t, "משחק מלא: 50 שחקנים", async () => {
  const g = await call("host_create_game", { name: "מלא", question_ids: ctx.qids }, host);
  // כולם נכנסים באותו רגע בדיוק, המקרה הקשה ביותר לדמויות כפולות
  const joins = await Promise.all(Array.from({ length: 50 }, (_, i) => call("join", { code: g.code, nickname: `שחקן ${i + 1}` })));
  t.eq(joins.filter((r) => r.ok).length, 50, "50 שחקנים נכנסו בבת אחת");
  t.eq((await call("join", { code: g.code, nickname: "51" })).error, "game_full", "השחקן ה-51 נדחה: המשחק מלא");
  const lobby = await call("public_state", { code: g.code });
  t.eq(new Set(lobby.players.map((p) => p.av % 50)).size, 50, "50 דמויות שונות, בלי כפולות");
  t.eq(joins.map((r) => r.av), joins.map((j) => lobby.players.find((p) => p.nickname === j.nickname).av), "כל טלפון קיבל את הדמות שבאמת נשמרה לו");
  const s = await call("host_start", { code: g.code }, host);
  await call("host_phase", { code: g.code, to: "answering" }, host);
  await Promise.all(joins.map((p, i) => call("submit_answer", { code: g.code, token: p.token, option: i < 21 ? 0 : 1 })));
  await lock(g.code);
  const b = await call("host_phase", { code: g.code, to: "betting" }, host);
  t.eq(b.state?.ranges, [{ min: 0, max: 12 }, { min: 13, max: 25 }, { min: 26, max: 38 }, { min: 39, max: 50 }], "טווחים ל-50: 0–12, 13–25, 26–38, 39–50");
  await Promise.all(joins.map((p, i) => call("submit_bet", { code: g.code, token: p.token, option: i % 4 })));
  await lock(g.code);
  await call("host_phase", { code: g.code, to: "reveal_bets" }, host);
  const rt = await call("host_phase", { code: g.code, to: "reveal_truth" }, host);
  t.eq([rt.state?.truth, rt.state?.correct_range, rt.state?.winners], [21, 1, 13], "50 תשובות בבת אחת: כולן נספרו (21 כן, 13 צדקו)");
  t.ok(s.ok, "המשחק התחיל");
  await call("host_end", { code: g.code }, host);
});

await part(t, "הצטרפות והחלפה בו-זמנית: אין דמויות כפולות", async () => {
  let worst = 0;
  for (let round = 0; round < 20; round++) {
    const g = await call("host_create_game", { name: "בו-זמני " + round, question_ids: ctx.qids }, host);
    const js = await Promise.all(Array.from({ length: 20 }, (_, i) => call("join", { code: g.code, nickname: `ש${i}` })));
    await Promise.all(js.slice(0, 10).map((j) => call("swap_avatar", { code: g.code, token: j.token })));
    const rows = fake.tables.players.filter((p) => p.game_id === gameRow(g.code).id);
    const held = rows.flatMap((p) => [...new Set([p.rounds.av, p.rounds.av_orig, p.rounds.av_new].filter(Number.isInteger))].map((a) => a % 50));
    worst = Math.max(worst, held.length - new Set(held).size);
    await call("host_end", { code: g.code }, host);
  }
  t.eq(worst, 0, "20 משחקים × 20 שחקנים שנכנסים יחד ו-10 שמחליפים יחד: אף דמות לא תפוסה פעמיים");
});

await part(t, "שחקן ממשחק אחר", async () => {
  const g1 = await call("host_create_game", { name: "א1", question_ids: ctx.qids }, host);
  const g2 = await call("host_create_game", { name: "א2", question_ids: ctx.qids }, host);
  const p1 = await call("join", { code: g1.code, nickname: "זר" });
  await call("join", { code: g2.code, nickname: "מקומי" });
  await call("host_start", { code: g2.code }, host);
  await call("host_phase", { code: g2.code, to: "answering" }, host);
  t.eq((await call("submit_answer", { code: g2.code, token: p1.token, option: 0 })).error, "player_not_found", "טוקן ממשחק אחר לא יכול לענות");
  t.eq((await call("rejoin", { code: g2.code, token: p1.token })).error, "player_not_found", "טוקן ממשחק אחר לא נכנס");
  const r = await call("submit_answer", { code: g2.code, token: p1.token, option: 0 });
  t.ok(r._status === 404, "וגם מחזיר 404");
  await call("host_end", { code: g1.code }, host); await call("host_end", { code: g2.code }, host);
});

await part(t, "סיום מוקדם", async () => {
  const g = await call("host_create_game", { name: "קצר", question_ids: ctx.qids }, host);
  const a = await call("join", { code: g.code, nickname: "א" });
  await call("join", { code: g.code, nickname: "ב" });
  await call("host_start", { code: g.code }, host);
  await call("host_phase", { code: g.code, to: "answering" }, host);
  await call("submit_answer", { code: g.code, token: a.token, option: 0 });
  const e = await call("host_end", { code: g.code }, host);
  t.eq([e.state?.status, e.state?.top?.length, e.state?.show_awards], ["ended", 2, false], "סיום באמצע שאלה: המשחק נגמר ויש פודיום");
  t.eq((await call("submit_answer", { code: g.code, token: a.token, option: 0 })).error, "phase_closed", "אחרי הסיום אי אפשר לענות");
});

await part(t, "Demo עם שחקנים וירטואליים", async () => {
  const d = await call("host_demo", { source: "bank", count: 5 }, host);
  t.ok(d.ok, "משחק Demo נוצר", d);
  const s = await call("public_state", { code: d.code });
  t.eq([s.count, s.state?.demo], [5, true], "5 שחקנים וירטואליים");
  t.ok(s.players.every((p) => p.nickname.endsWith("🤖")), "כל הווירטואליים מסומנים ב-🤖");
  await call("host_start", { code: d.code }, host);
  await call("host_phase", { code: d.code, to: "answering" }, host);
  await lock(d.code);
  const after = await call("public_state", { code: d.code });
  t.eq(after.state?.answered, 5, "השחקנים הווירטואליים ענו לבד כשהזמן נגמר");
  await call("host_end", { code: d.code }, host);
});

await part(t, "ניקוי היסטוריה", async () => {
  const draft = await call("host_create_game", { name: "ספרייה", question_ids: ctx.qids, save: true }, host);
  const open = await call("host_create_game", { name: "פתוח עכשיו", question_ids: ctx.qids }, host);
  const p = await call("join", { code: open.code, nickname: "נשאר" });
  const qBefore = fake.tables.questions.length;
  const r = await call("host_clear_history", { keep: open.code }, host);
  t.ok(r.ok && r.deleted >= 1, "משחקים שהסתיימו נמחקו", r);
  t.eq([r.left, r.kept], [1, open.code], "נשאר רק המשחק שפתוח עכשיו");
  t.ok(gameRow(draft.code), "המשחק בספרייה לא נמחק");
  t.eq(fake.tables.questions.length, qBefore, "מאגר השאלות לא נמחק");
  t.eq((await call("rejoin", { code: open.code, token: p.token })).nickname, "נשאר", "השחקן במשחק הפתוח עדיין מחובר");
  t.ok(!gameRow(ctx.code), "המשחק הישן נמחק עם השחקנים שלו");
  t.eq(fake.tables.players.filter((x) => x.game_id === undefined).length, 0, "לא נשארו שחקנים יתומים");
});

process.exit(t.summary() ? 1 : 0);
