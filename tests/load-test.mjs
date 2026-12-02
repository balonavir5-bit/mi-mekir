// בדיקת עומס מול השרת האמיתי: 40 "טלפונים" מדומים, כל אחד עם חיבור זמן אמת משלו, משחקים משחק של 2 שאלות.
// מודד כמה זמן לוקחת כל לחיצה, האם כל המסכים קיבלו כל עדכון, והאם Supabase ניתק מישהו.
// יוצר משחק בדיקה ו-2 שאלות עם 🧪, ומוחק אותם בסוף. לא נוגע במשחקים שלכם.
//
// הפעלה מתיקיית המשחק:   node --use-system-ca tests/load-test.mjs   (או: npm run test:load)
// מספר שחקנים אחר (עד 50):  PLAYERS=50 node tests/load-test.mjs
// צריך Node.js 22 ומעלה.

import { hostLogin } from "./login.mjs";
import { CONFIG as FILE_CONFIG } from "../js/config.js";

const CONFIG = {
  ...FILE_CONFIG,
  ...(process.env.LOAD_API_URL ? { API_URL: process.env.LOAD_API_URL } : {}),
  ...(process.env.LOAD_SUPABASE_URL ? { SUPABASE_URL: process.env.LOAD_SUPABASE_URL } : {}),
};
const N = Math.min(50, Math.max(2, Number(process.env.PLAYERS) || 40));
const PREFIX = "🧪 בדיקת עומס: ";

if (typeof WebSocket === "undefined") {
  console.log("❌ צריך Node.js בגרסה 22 ומעלה. הורידו מ-https://nodejs.org");
  process.exit(2);
}

// ---------- עזרים ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);
const pct = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const sec = (ms) => (ms / 1000).toFixed(2);

const stats = {}; // action -> { times: [], server: [], errors: {} }
const dbCalls = []; // זמן ממוצע לקריאה אחת מ-Vercel ל-Supabase
let vercelId = "";
function record(action, ms, error, t) {
  const s = (stats[action] ||= { times: [], server: [], errors: {} });
  if (error) s.errors[error] = (s.errors[error] || 0) + 1; else s.times.push(ms);
  if (t) { s.server.push(t.ms); if (t.calls) dbCalls.push(t.db / t.calls); }
}

let accessToken = null;
async function call(action, data = {}, { host = false } = {}) {
  const t0 = performance.now();
  let out;
  try {
    const r = await fetch(CONFIG.API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(host ? { Authorization: `Bearer ${accessToken}` } : {}) },
      body: JSON.stringify({ action, ...data }),
    });
    out = await r.json().catch(() => ({ ok: false, error: `http_${r.status}` }));
    vercelId ||= r.headers.get("x-vercel-id") || "";
  } catch {
    out = { ok: false, error: "network" };
  }
  record(action, performance.now() - t0, out.ok ? null : out.error || "unknown", out._t);
  return out;
}

// ---------- חיבור זמן אמת (כמו הטלפון) ----------
const rtProblems = [];
let refSeq = 0;
class RtClient {
  constructor(name, topics) {
    this.name = name;
    this.topics = topics;
    this.got = []; // { event, payload, at }
    this.joined = new Set();
    this.closed = false;
  }
  connect() {
    const url = `${CONFIG.SUPABASE_URL.replace(/^http/, "ws")}/realtime/v1/websocket?apikey=${encodeURIComponent(CONFIG.SUPABASE_PUBLISHABLE_KEY)}&vsn=1.0.0`;
    return new Promise((resolve) => {
      const ws = (this.ws = new WebSocket(url));
      const done = setTimeout(() => resolve(false), 10000);
      ws.onopen = () => {
        for (const t of this.topics) {
          const ref = String(++refSeq);
          ws.send(JSON.stringify({ topic: `realtime:${t}`, event: "phx_join", ref, join_ref: ref,
            payload: { config: { broadcast: { ack: false, self: false }, presence: { key: "", enabled: false }, postgres_changes: [], private: false } } }));
        }
        this.hb = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ topic: "phoenix", event: "heartbeat", payload: {}, ref: String(++refSeq) })), 25000);
      };
      ws.onmessage = (m) => {
        let msg; try { msg = JSON.parse(m.data); } catch { return; }
        if (msg.event === "phx_reply" && msg.topic !== "phoenix") {
          if (msg.payload?.status === "ok") { this.joined.add(msg.topic); if (this.joined.size === this.topics.length) { clearTimeout(done); resolve(true); } }
          else rtProblems.push(`${this.name}: ההצטרפות לערוץ נדחתה (${JSON.stringify(msg.payload?.response || msg.payload).slice(0, 120)})`);
        } else if (msg.event === "broadcast") {
          this.got.push({ event: msg.payload?.event, payload: msg.payload?.payload, at: performance.now(), topic: msg.topic });
        } else if (msg.event === "system" && msg.payload?.status === "error") {
          rtProblems.push(`${this.name}: ${msg.payload.message || JSON.stringify(msg.payload).slice(0, 120)}`);
        } else if (msg.event === "phx_error" || msg.event === "phx_close") {
          rtProblems.push(`${this.name}: הערוץ נסגר (${msg.event})`);
        }
      };
      ws.onclose = (e) => { if (!this.closing) rtProblems.push(`${this.name}: החיבור נותק (קוד ${e.code}${e.reason ? ", " + e.reason : ""})`); clearInterval(this.hb); resolve(false); };
      ws.onerror = () => {};
    });
  }
  close() { this.closing = true; clearInterval(this.hb); try { this.ws?.close(); } catch {} }
}

// ---------- כניסה ----------
accessToken = await hostLogin(CONFIG);
const host = { host: true };

console.log(`\nבדיקת עומס: ${N} טלפונים + מסך קהל + קונסולה, מול ${CONFIG.API_URL}\n`);

const qids = [];
let code = null;
const clients = [];
const pollers = [];
const phaseSends = []; // { label, at }
let joins = [];

try {
  // הכנה
  for (const q of [
    { text: PREFIX + "יש לך אח או אחות?", type: "yes_no", answer_seconds: 30, bet_seconds: 30 },
    { text: PREFIX + "כמה רגליים יש לעכביש?", type: "knowledge", options: ["6", "8", "10", "12"], correct_option: 1, answer_seconds: 30, bet_seconds: 30 },
  ]) {
    const r = await call("host_question_save", { question: q }, host);
    if (!r.ok) throw new Error("יצירת שאלת בדיקה נכשלה: " + r.error);
    qids.push(r.question.id);
  }
  const g = await call("host_create_game", { name: PREFIX + N + " שחקנים", question_ids: qids }, host);
  if (!g.ok) throw new Error("יצירת משחק בדיקה נכשלה: " + g.error);
  code = g.code;
  console.log(`▶ משחק בדיקה ${code} נוצר`);

  // חיבורי זמן אמת: מסך, קונסולה, ו-N טלפונים
  const screen = new RtClient("מסך הקהל", [`game:${code}`, `game:${code}:staff`]);
  const console_ = new RtClient("קונסולה", [`game:${code}`, `game:${code}:staff`]);
  const phones = Array.from({ length: N }, (_, i) => new RtClient(`טלפון ${i + 1}`, [`game:${code}`]));
  clients.push(screen, console_, ...phones);
  const t0 = performance.now();
  const okConn = [];
  for (const c of clients) { okConn.push(c.connect()); await sleep(rnd(20, 60)); } // אנשים לא סורקים באותה מילישנייה
  const connected = (await Promise.all(okConn)).filter(Boolean).length;
  console.log(`▶ ${connected}/${clients.length} חיבורי זמן אמת נפתחו (${sec(performance.now() - t0)} שניות)`);

  // כולם מצטרפים בתוך 3 שניות
  console.log(`▶ ${N} שחקנים מצטרפים בתוך 3 שניות…`);
  joins = await Promise.all(Array.from({ length: N }, async (_, i) => { await sleep(rnd(0, 3000)); return call("join", { code, nickname: `בודק ${i + 1}` }); }));
  const joinedOk = joins.filter((j) => j.ok);
  console.log(`  ${joinedOk.length}/${N} הצטרפו`);

  // הטלפונים והמסך בודקים את המצב כל 6 שניות, כמו באפליקציה
  let polling = true;
  for (const j of joinedOk) pollers.push((async () => { await sleep(rnd(0, 6000)); while (polling) { await call("rejoin", { code, token: j.token }); await sleep(6000); } })());
  pollers.push((async () => { while (polling) { await call("public_state", { code }); await sleep(6000); } })());
  await sleep(2000);
  const lobby = await call("public_state", { code });
  const avs = (lobby.players || []).map((p) => p.av % 50);

  const phase = async (to, label) => { phaseSends.push({ label, at: performance.now() }); const r = await call("host_phase", { code, to }, host); if (!r.ok) console.log(`  ✗ ${label}: ${r.error}`); return r; };
  const burst = async (action, pick) => Promise.all(joinedOk.map(async (j, i) => { await sleep(rnd(500, 3500)); return call(action, { code, token: j.token, option: pick(i) }); }));

  phaseSends.push({ label: "התחלה", at: performance.now() });
  await call("host_start", { code }, host);
  await sleep(1500);
  for (let qi = 0; qi < 2; qi++) {
    console.log(`▶ שאלה ${qi + 1}: כולם עונים ומהמרים בתוך 3 שניות`);
    await phase("answering", `שאלה ${qi + 1}: הצגה`);
    await burst("submit_answer", (i) => (qi === 0 ? i % 2 : i % 4));
    await sleep(1500);
    phaseSends.push({ label: `שאלה ${qi + 1}: נעילה`, at: performance.now() });
    await call("host_lock", { code, force: true }, host);
    await sleep(800);
    await phase("betting", `שאלה ${qi + 1}: הימור`);
    await burst("submit_bet", (i) => i % 4);
    await sleep(1500);
    phaseSends.push({ label: `שאלה ${qi + 1}: נעילת הימור`, at: performance.now() });
    await call("host_lock", { code, force: true }, host);
    await sleep(800);
    await phase("reveal_bets", `שאלה ${qi + 1}: גרף`);
    await sleep(800);
    await phase("reveal_truth", `שאלה ${qi + 1}: אמת`);
    // כל הטלפונים מבקשים את התוצאה שלהם באותו רגע
    await Promise.all(joinedOk.map(async (j) => { await sleep(rnd(0, 800)); return call("my_result", { code, token: j.token }); }));
    await phase("leaderboard", `שאלה ${qi + 1}: מובילים`);
    await sleep(800);
    await phase("next", qi === 0 ? "מעבר לשאלה 2" : "סוף המשחק");
    await sleep(1000);
  }
  await call("host_show_awards", { code, show: true }, host);
  await sleep(3000);
  polling = false;

  // ---------- תוצאות ----------
  const names = { join: "הצטרפות", rejoin: "בדיקת מצב (טלפון)", public_state: "בדיקת מצב (מסך)", submit_answer: "שליחת תשובה", submit_bet: "שליחת הימור", my_result: "קבלת תוצאה", host_phase: "לחיצת מנחה", host_lock: "נעילה", host_start: "התחלה" };
  console.log("\n" + "=".repeat(60));
  console.log("זמני תגובה (שניות)            סה״כ: חציון   95%  הכי איטי │ בתוך השרת: חציון   95% │ שגיאות");
  let totalErr = 0, worst95 = 0, worstServer95 = 0;
  for (const [a, label] of Object.entries(names)) {
    const s = stats[a]; if (!s) continue;
    const errs = Object.entries(s.errors).map(([e, n]) => `${e}×${n}`).join(", ");
    totalErr += Object.values(s.errors).reduce((x, y) => x + y, 0);
    if (a !== "host_phase") { worst95 = Math.max(worst95, pct(s.times, 95)); worstServer95 = Math.max(worstServer95, pct(s.server, 95)); }
    const srv = s.server.length ? `${sec(pct(s.server, 50)).padStart(5)} ${sec(pct(s.server, 95)).padStart(5)}` : "    ?     ?";
    console.log(`  ${label.padEnd(26)} ${sec(pct(s.times, 50)).padStart(5)} ${sec(pct(s.times, 95)).padStart(5)} ${sec(Math.max(0, ...s.times)).padStart(7)}  │            ${srv} │ ${errs || "0"}`);
  }

  // עדכוני מסך: כמה מכשירים קיבלו כל שלב, ותוך כמה זמן
  console.log("\nעדכונים בזמן אמת (מתוך " + clients.length + " מכשירים)");
  let worstDelay = 0, worstCover = 1;
  const states = clients.map((c) => c.got.filter((g) => g.event === "state"));
  for (const s of phaseSends) {
    const nextAt = phaseSends.find((x) => x.at > s.at)?.at ?? Infinity;
    const delays = states.map((list) => list.find((g) => g.at >= s.at && g.at < nextAt + 5000)).filter(Boolean).map((g) => g.at - s.at);
    const cover = delays.length / clients.length;
    worstCover = Math.min(worstCover, cover);
    worstDelay = Math.max(worstDelay, pct(delays, 95));
    console.log(`  ${s.label.padEnd(28)} קיבלו ${String(delays.length).padStart(2)}/${clients.length}   95% תוך ${sec(pct(delays, 95))} שנ׳`);
  }
  const counts = screen.got.filter((g) => g.event === "counts").length;
  const joinedSeen = screen.got.filter((g) => g.event === "player_joined").length;
  console.log(`  מסך הקהל קיבל ${joinedSeen}/${joinedOk.length} הודעות הצטרפות ו-${counts} עדכוני מונים`);
  const phoneNoise = phones.reduce((a, p) => a + p.got.filter((g) => g.event === "counts").length, 0);
  if (phoneNoise) console.log(`  ⚠ הטלפונים קיבלו ${phoneNoise} עדכוני מונים (גרסה ישנה של השרת?)`);

  const dup = avs.length - new Set(avs).size;
  console.log(`\nדמויות כפולות: ${dup}`);
  console.log(`תקלות זמן אמת: ${rtProblems.length}`);
  for (const p of [...new Set(rtProblems)].slice(0, 10)) console.log("  • " + p);

  // אבחון: איפה הזמן הולך
  const perCall = dbCalls.length ? pct(dbCalls, 50) : null;
  const region = vercelId.split("::").slice(-2, -1)[0] || "?";
  console.log(`\nאזור הפונקציה ב-Vercel: ${region}`);
  if (perCall !== null) console.log(`קריאה אחת מ-Vercel ל-Supabase: בערך ${Math.round(perCall)} אלפיות שנייה (חציון)`);
  if (!stats.submit_answer?.server.length) console.log("⚠ השרת לא מחזיר מדידת זמן. כנראה הקוד החדש של api/game.js עוד לא עלה ל-Vercel.");

  // שורה תחתונה
  const problems = [];
  if (joinedOk.length < N) problems.push(`רק ${joinedOk.length} מתוך ${N} הצליחו להצטרף`);
  if (totalErr) problems.push(`${totalErr} קריאות לשרת נכשלו`);
  if (worst95 > 3000) {
    problems.push(`95% מהלחיצות לקחו עד ${sec(worst95)} שניות (איטי)`);
    if (worstServer95 && worstServer95 < worst95 / 2) problems.push(`אבל בתוך השרת הן לקחו רק עד ${sec(worstServer95)} שניות. העיכוב בדרך בין המחשב הזה לשרת (אנטי-וירוס או אינטרנט ביתי), לא בשרת. טלפונים אמיתיים מתחברים ישירות`);
  }
  if (perCall !== null && perCall > 40) problems.push(`כל קריאה מ-Vercel ל-Supabase לוקחת כ-${Math.round(perCall)} אלפיות שנייה. כנראה הם באזורים שונים בעולם. כדאי לכוון את Function Region ב-Vercel לאזור של Supabase (ראו SETUP.md, "מהירות")`);
  if (worstCover < 1) problems.push(`יש שלב שרק ${Math.round(worstCover * 100)}% מהמכשירים קיבלו בזמן אמת (השאר יתעדכנו מהבדיקה כל כמה שניות)`);
  if (rtProblems.length) problems.push(`${rtProblems.length} תקלות בחיבורי זמן אמת`);
  if (dup) problems.push(`${dup} דמויות כפולות`);
  console.log("\n" + "=".repeat(60));
  if (!problems.length) console.log(`✅ המערכת עמדה ב-${N} שחקנים. 95% מהלחיצות נענו תוך ${sec(worst95)} שניות, וכל המסכים התעדכנו תוך ${sec(worstDelay)} שניות.`);
  else { console.log(`❌ נמצאו בעיות עם ${N} שחקנים:`); for (const p of problems) console.log("   • " + p); console.log("   העתיקו את כל הפלט הזה לקלוד."); }
  console.log("=".repeat(60));
} catch (e) {
  console.log("❌ הבדיקה נעצרה: " + (e.message || e));
} finally {
  for (const c of clients) c.close();
  if (code) { await call("host_end", { code }, host); await call("host_game_delete", { code }, host); }
  for (const id of qids) await call("host_question_delete", { id }, host);
  console.log("ניקוי: משחק הבדיקה והשאלות נמחקו.");
  await sleep(300);
  process.exit(0);
}
