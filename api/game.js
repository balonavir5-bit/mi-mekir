// הפונקציה היחידה של המשחק. ראו spec/ARCHITECTURE.md, סעיף "לוגיקה".
// המפתחות נקראים ממשתני הסביבה של Vercel בלבד, ולעולם לא חוזרים לדפדפן.
// SUPABASE_URL, SUPABASE_SECRET_KEY, ALLOWED_ORIGIN, HOST_USER_ID, GEMINI_API_KEY (ואופציונלי GEMINI_MODEL)

import { createHash, randomBytes, randomInt } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

// מדידת זמן לכל בקשה: כמה קריאות ל-Supabase היו וכמה זמן לקחו. חוזר בתשובה כ-_t (לבדיקת העומס).
const timing = new AsyncLocalStorage();

const MAX_BODY_CHARS = 8000;
const MAX_PLAYERS = 50;

// סדר השלבים בכל שאלה.
const PHASES = ["question_ready", "answering", "answering_ended", "betting", "betting_ended", "reveal_bets", "reveal_truth", "leaderboard"];
const phaseAt = (p) => PHASES.indexOf(p);

// ---------- עזרים ----------

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", process.env.ALLOWED_ORIGIN || "");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Vary", "Origin");
}

function send(res, status, body) {
  res.status(status).json(body);
}

class ApiError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

// המפתחות החדשים של Supabase (sb_secret_...) אינם JWT, ולכן נשלחים רק בכותרת apikey.
function secretHeaders(extra = {}) {
  return { apikey: process.env.SUPABASE_SECRET_KEY, "Content-Type": "application/json", ...extra };
}

// קריאה ל-Supabase REST עם המפתח הסודי. מחזירה { status, data }.
async function db(method, path, body, prefer) {
  const t0 = Date.now();
  const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: secretHeaders(prefer ? { Prefer: prefer } : {}),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  const tm = timing.getStore();
  if (tm) { tm.calls++; tm.db += Date.now() - t0; }
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok && r.status !== 409) {
    console.error("db", method, path, r.status, text);
    throw new ApiError("db_error", 500);
  }
  return { status: r.status, data };
}

// שליחת Broadcast לערוץ game:<code> דרך ה-REST של Supabase Realtime.
// staff: הודעות שרק מסך הקהל והקונסולה צריכים (מונים, הצטרפות, דמויות) נשלחות לערוץ נפרד game:<code>:staff.
// כך הודעה כזו מגיעה ל-2 מסכים ולא לכל 40 הטלפונים, ולא עוברים את מגבלת ההודעות לשנייה של Supabase.
async function broadcast(code, event, payload, staff = false) {
  const r = await fetch(`${process.env.SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: "POST",
    headers: secretHeaders(),
    body: JSON.stringify({ messages: [{ topic: `game:${code}${staff ? ":staff" : ""}`, event, payload, private: false }] }),
  });
  if (!r.ok) console.error("broadcast", r.status, await r.text());
  return r.ok;
}

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const cleanCode = (c) => String(c || "").replace(/\D/g, "").slice(0, 6);
const qKey = (i) => `q${i}`;

// ---------- דמויות שחקנים ----------
// הדמות נשמרת ב-rounds.av (בלי שינוי טבלה). av % 50 = הדמות, Math.floor(av / 50) = צבע המסגרת.
const AVATARS = 50;
const avOf = (p) => (Number.isInteger(p?.rounds?.av) ? p.rounds.av : null);
// הדמויות ששחקן תופס: הנוכחית, וגם המקורית והחדשה אם החליף (כדי שתמיד יוכל לחזור אליהן).
const avsOf = (p) => [p?.rounds?.av, p?.rounds?.av_orig, p?.rounds?.av_new].filter((a, i, all) => Number.isInteger(a) && all.indexOf(a) === i);
// הדמות הפחות בשימוש, בהגרלה בין השוות. כך אין כפולה עד שכל ה-50 תפוסות, ואז הסדרה חוזרת עם מסגרת אחרת.
// avoid: מספרי דמויות (0-49) שאסור לבחור, למשל הדמות שהשחקן כבר מחזיק.
function pickAvatar(others, avoid = []) {
  const used = new Array(AVATARS).fill(0);
  for (const p of others) for (const a of avsOf(p)) used[a % AVATARS]++;
  let pool = [];
  let min = Infinity;
  for (let i = 0; i < AVATARS; i++) {
    if (avoid.includes(i)) continue;
    if (used[i] < min) { min = used[i]; pool = [i]; } else if (used[i] === min) pool.push(i);
  }
  const k = pool[Math.floor(Math.random() * pool.length)];
  return k + AVATARS * min;
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// כמה שחקנים שנכנסים באותו רגע יכולים להגריל אותה דמות. אחרי השמירה בודקים שוב:
// אם שחקן אחר כבר מחזיק את הדמות שלי, אני (המאוחר יותר) מגריל מחדש, עד שאין התנגשות.
// בהצטרפות: רק מי שהצטרף קודם "זוכה" בדמות. בהחלפה: כל שחקן אחר זוכה, והמחליף מגריל שוב.
async function settleAvatar(game, meId, { swapping = false } = {}) {
  let me = null;
  for (let tries = 0; tries < 8; tries++) {
    const all = await listPlayers(game.id, "id,joined_at,rounds");
    const idx = all.findIndex((p) => p.id === meId);
    if (idx < 0) return null;
    me = all[idx];
    const mine = avOf(me);
    const others = all.filter((p) => p.id !== meId);
    const rivals = swapping ? others : all.slice(0, idx);
    if (mine === null || !rivals.some((p) => avsOf(p).includes(mine))) return me;
    if (others.length >= AVATARS) return me; // 50 שחקנים: אין דמות פנויה, נשארים עם מסגרת אחרת
    const keep = [me.rounds?.av_orig, me.rounds?.av_new].filter((a) => Number.isInteger(a) && a !== mine).map((a) => a % AVATARS);
    const av = pickAvatar(others, keep);
    const rounds = { ...(me.rounds || {}), av, ...(swapping ? { av_new: av } : { av_orig: av }) };
    await db("PATCH", `players?id=eq.${me.id}`, { rounds });
    me = { ...me, rounds };
    await pause(20 + Math.random() * 60); // לתת לשחקן המתחרה לסיים לפני שבודקים שוב
  }
  return me;
}

const nowIso = () => new Date().toISOString();

function cleanNickname(n) {
  const s = String(n || "").replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim();
  if (s.length < 1) throw new ApiError("nickname_empty");
  if (s.length > 24) throw new ApiError("nickname_too_long");
  return s;
}

const GAME_FIELDS = "id,name,code,status,question_ids,current_index,phase,phase_started_at,phase_ends_at,player_count_at_start,current_round,settings,paused_remaining_ms";

async function getGame(code) {
  const c = cleanCode(code);
  if (c.length !== 6) throw new ApiError("game_not_found", 404);
  const { data } = await db("GET", `games?code=eq.${c}&select=${GAME_FIELDS}&limit=1`);
  if (!data?.length) throw new ApiError("game_not_found", 404);
  return data[0];
}

async function listPlayers(gameId, fields = "id,nickname,joined_at") {
  const { data } = await db("GET", `players?game_id=eq.${gameId}&select=${fields}&order=joined_at.asc,id.asc`);
  return data || [];
}

const PLAYER_FIELDS = "id,game_id,nickname,rounds,total_score,correct_count,rank,prev_rank";

async function getPlayer(game, token) {
  const hash = sha256(String(token || ""));
  const { data } = await db("GET", `players?game_id=eq.${game.id}&token_hash=eq.${hash}&select=${PLAYER_FIELDS}&limit=1`);
  if (!data?.length) throw new ApiError("player_not_found", 404);
  return data[0];
}

// המשחק והשחקן בבת אחת (שתי קריאות במקביל, במקום אחת אחרי השנייה). הטוקן ייחודי, ובודקים שהשחקן שייך למשחק.
async function getGameAndPlayer(code, token, { required = true } = {}) {
  const hash = sha256(String(token || ""));
  const [game, res] = await Promise.all([
    getGame(code),
    db("GET", `players?token_hash=eq.${hash}&select=${PLAYER_FIELDS}&limit=1`),
  ]);
  const me = res.data?.[0];
  const mine = me && me.game_id === game.id ? me : null;
  if (!mine && required) throw new ApiError("player_not_found", 404);
  return { game, me: mine };
}

// מטמון קצר לשאלות: בזמן משחק אותה שאלה נקראת שוב ושוב, וכך חוסכים קריאה למסד בכל לחיצה.
const qCache = new Map(); // id -> { q, at }
const Q_TTL = 60_000;

async function getQuestion(game) {
  const id = (game.question_ids || [])[game.current_index];
  if (!id) return null;
  const hit = qCache.get(id);
  if (hit && Date.now() - hit.at < Q_TTL) return hit.q;
  const { data } = await db("GET", `questions?id=eq.${id}&select=id,text,type,options,correct_option,bet_ranges,bet_text,answer_seconds,bet_seconds,base_points&limit=1`);
  const q = data?.[0] || null;
  if (q) qCache.set(id, { q, at: Date.now() });
  return q;
}

// ---------- חישובים (בקוד, לא במודל) ----------

// טווחים בלי חפיפה שמכסים בדיוק 0 עד n (מספר השחקנים במשחק). עד ארבעה טווחים.
// עם 3 שחקנים ומעלה: ארבעה טווחים, למשל 6 שחקנים = 0–1, 2–3, 4–5, 6.
// עם פחות: טווח לכל מספר אפשרי (שחקן אחד = 0, 1), כדי שלא יוצג טווח שאי אפשר להגיע אליו.
export function autoRanges(n) {
  const top = Math.max(1, Math.floor(n) || 0);
  const values = top + 1;
  const parts = Math.min(4, values);
  const base = Math.floor(values / parts), extra = values % parts;
  const out = [];
  let min = 0;
  for (let k = 0; k < parts; k++) {
    const size = base + (k < extra ? 1 : 0);
    out.push({ min, max: min + size - 1 });
    min += size;
  }
  return out;
}

// טווחים ידניים מהמאגר נשמרים כמו שהם, כל עוד כל הטווחים אפשריים עם מספר השחקנים במשחק.
// אם יש טווח שמתחיל מעל מספר השחקנים (למשל "20+" כששיחקו 6), עוברים לטווחים אוטומטיים.
export function roundRanges(q, n) {
  const manual = Array.isArray(q?.bet_ranges) && q.bet_ranges.length === 4 ? q.bet_ranges : null;
  if (manual && manual[3].min <= n) return manual;
  return autoRanges(n);
}

// הטווח שבו נמצאת האמת. אם האמת גבוהה מהטווח האחרון, נחשב הטווח האחרון.
function rangeOf(truth, ranges) {
  const i = (ranges || []).findIndex((r) => inRange(truth, r));
  if (i >= 0) return i;
  const last = (ranges || []).length - 1;
  return last >= 0 && truth > (ranges[last].max ?? Infinity) ? last : -1;
}

// בונוס מהירות לפי הטבלה ב-ARCHITECTURE (ל-15 שניות), מותאם באופן יחסי לזמן ההימור של השאלה.
export function speedBonus(ms, seconds = 15) {
  const s = (Math.max(0, ms) / 1000) * (15 / (seconds || 15));
  return s < 2 ? 500 : s < 5 ? 400 : s < 8 ? 300 : s < 11 ? 200 : s < 13 ? 100 : 0;
}

// מיקום: ניקוד כולל, ואז מספר הצדקות, ואז זמן תגובה מצטבר נמוך יותר. שוויון מלא = אותו מקום.
export function rankPlayers(players) {
  const sorted = [...players].sort((a, b) =>
    b.total_score - a.total_score || b.correct_count - a.correct_count || a.total_bet_ms - b.total_bet_ms || String(a.id).localeCompare(String(b.id)));
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    p.rank = prev && prev.total_score === p.total_score && prev.correct_count === p.correct_count && prev.total_bet_ms === p.total_bet_ms ? prev.rank : i + 1;
  });
  return sorted;
}

const inRange = (x, r) => x >= r.min && (r.max === null || x <= r.max);

function isCorrectAnswer(q, answer) {
  return q.type === "knowledge" ? answer === q.correct_option : answer === 0; // 0 = "כן"
}

// אלופים נוספים בסוף המשחק: הכי הרבה הימורים נכונים, הכי הרבה בונוס מהירות, והכי הרבה "כן".
// בשוויון מוצגים כל השווים (עד 3). פרס שאף אחד לא זכה בו (0) לא מוצג.
async function computeAwards(game) {
  const players = await listPlayers(game.id, "id,nickname,rounds,correct_count");
  const ids = (game.question_ids || []).map(String);
  const { data: qs } = ids.length ? await db("GET", `questions?id=in.(${ids.join(",")})&select=id,type`) : { data: [] };
  const typeOf = new Map((qs || []).map((q) => [q.id, q.type]));
  const stats = players.map((p) => {
    let bets = 0, bonus = 0, yes = 0;
    ids.forEach((id, i) => {
      const e = p.rounds?.[qKey(i)];
      if (!e) return;
      if (e.correct) bets++;
      bonus += e.bonus || 0;
      if (typeOf.get(id) === "yes_no" && e.answer === 0) yes++;
    });
    return { nickname: p.nickname, av: avOf(p), bets, bonus, yes };
  });
  const best = (field) => {
    const max = Math.max(0, ...stats.map((x) => x[field]));
    if (!max) return null;
    const who = stats.filter((x) => x[field] === max);
    return { value: max, players: who.slice(0, 3).map((x) => ({ nickname: x.nickname, av: x.av })), more: Math.max(0, who.length - 3) };
  };
  return { bets: best("bets"), bonus: best("bonus"), yes: best("yes") };
}

// המידע הציבורי בלבד. לעולם לא כולל תשובה של שחקן מסוים או את התשובה הנכונה לפני החשיפה.
function publicView(game, q, extra = {}) {
  const p = phaseAt(game.phase);
  const round = game.current_round || {};
  const view = {
    status: game.status,
    phase: game.status === "live" ? game.phase : null,
    index: game.current_index,
    total: (game.question_ids || []).length,
    phase_ends_at: game.phase_ends_at,
    duration: game.phase_ends_at && game.phase_started_at
      ? Math.round((Date.parse(game.phase_ends_at) - Date.parse(game.phase_started_at)) / 1000) : null,
    paused: game.paused_remaining_ms !== null && game.paused_remaining_ms !== undefined,
    remaining_ms: game.paused_remaining_ms ?? null,
    server_now: nowIso(),
    demo: !!game.settings?.demo,
    sound: game.settings?.sound !== false, // צלילים במסך הקהל. המנחה מפעיל ומכבה מהקונסולה.
    ...extra,
  };
  if (game.status === "live" && q && p >= phaseAt("answering")) {
    view.question = { text: q.text, type: q.type, options: q.options, bet_text: q.bet_text || null };
  }
  if (p >= phaseAt("betting")) { view.ranges = round.ranges; view.players_n = round.n ?? null; }
  if (p >= phaseAt("reveal_bets")) view.bets = round.bets;
  if (p >= phaseAt("leaderboard") || game.status === "ended") view.top = round.top || [];
  if (game.status === "ended") { view.awards = round.awards || null; view.show_awards = !!round.show_awards; }
  if (p >= phaseAt("reveal_truth")) {
    view.truth = round.truth;
    view.correct_range = round.correct_range;
    view.winners = round.winners;
    view.winners_list = round.winners_list || [];
    if (q?.type === "knowledge") view.correct_option = q.correct_option;
  }
  return view;
}

async function countSubmitted(game, field) {
  const { data } = await db("GET", `players?game_id=eq.${game.id}&rounds->${qKey(game.current_index)}->>${field}=not.is.null&select=id`);
  return data?.length || 0;
}

// מעבר מצב מותנה: מתבצע רק אם המשחק עדיין בשלב from. מחזיר את המשחק המעודכן, או null.
async function transition(game, from, patch) {
  const { data } = await db(
    "PATCH", `games?id=eq.${game.id}&phase=eq.${from}&current_index=eq.${game.current_index}`,
    patch, "return=representation"
  );
  return data?.[0] ? { ...game, ...data[0] } : null;
}

async function finishTimeChange(code, next) {
  const g = next || await getGame(code);
  const q = await getQuestion(g);
  if (next) await announce(g, q);
  return { ok: true, state: publicView(g, q) };
}

async function announce(game, q) {
  await broadcast(game.code, "state", publicView(game, q));
}

const SCORE_FIELDS = "id,game_id,nickname,token_hash,rounds,total_score,correct_count,total_bet_ms,rank,prev_rank";

// מחשב את הניקוד של הסבב לכל השחקנים ושומר בבקשה אחת. שחקן שכבר קיבל ניקוד בסבב הזה לא מקבל שוב.
async function scoreRound(game, q, correct_range, loaded) {
  const k = qKey(game.current_index);
  const players = (loaded || await listPlayers(game.id, SCORE_FIELDS)).map((p) => ({ ...p, rounds: structuredClone(p.rounds || {}) }));
  if (!players.length) return { players: [], top: [] };
  const base = q.base_points || 1000;
  const fresh = players.some((p) => p.rounds?.[k]?.points === undefined);
  for (const p of players) {
    p.total_score ||= 0; p.correct_count ||= 0; p.total_bet_ms ||= 0;
    const e = { ...(p.rounds?.[k] || {}) };
    if (e.points !== undefined) continue;
    const bet = e.bet;
    const right = bet !== undefined && bet !== null && bet === correct_range;
    e.base = right ? base : 0;
    e.bonus = right ? speedBonus(e.bet_ms ?? 0, q.bet_seconds) : 0;
    e.points = e.base + e.bonus;
    e.correct = right;
    p.total_score += e.points;
    if (right) p.correct_count += 1;
    p.total_bet_ms += bet !== undefined && bet !== null ? (e.bet_ms ?? 0) : (q.bet_seconds || 15) * 1000;
    p.rounds = { ...(p.rounds || {}), [k]: e };
    p.prev_rank = p.rank ?? null;
  }
  const ranked = rankPlayers(players);
  if (fresh) {
    await db("POST", "players?on_conflict=id", ranked.map((p) => ({
      id: p.id, game_id: p.game_id, nickname: p.nickname, token_hash: p.token_hash, rounds: p.rounds,
      total_score: p.total_score, correct_count: p.correct_count, total_bet_ms: p.total_bet_ms, rank: p.rank, prev_rank: p.prev_rank,
    })), "resolution=merge-duplicates,return=minimal");
  }
  const top = ranked.slice(0, 4).map((p) => ({ nickname: p.nickname, av: avOf(p), score: p.total_score, rank: p.rank, prev_rank: p.prev_rank }));
  return { players: ranked, top };
}

// ---------- אימות מנחה ----------

// כל פעולת ניהול דורשת כניסה. Supabase Auth מאמת את הטוקן, ואנחנו בודקים שזה המנחה.
async function requireHost(req) {
  const auth = String(req.headers?.authorization || "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) throw new ApiError("auth_required", 401);
  if (!process.env.HOST_USER_ID) throw new ApiError("host_not_configured", 500);
  // טוקן שכבר אומת בדקות האחרונות לא נבדק שוב מול Supabase. חוסך קריאה בכל לחיצה של המנחה.
  const key = sha256(token);
  const hit = authCache.get(key);
  if (hit && hit > Date.now()) return { id: process.env.HOST_USER_ID };
  const r = await fetch(`${process.env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: process.env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${token}` },
  });
  if (!r.ok) throw new ApiError("auth_required", 401);
  const user = await r.json();
  if (user?.id !== process.env.HOST_USER_ID) throw new ApiError("not_host", 403);
  const exp = tokenExpiry(token);
  authCache.set(key, Math.min(Date.now() + 5 * 60_000, exp ? exp - 5_000 : Infinity));
  return user;
}

const authCache = new Map(); // sha256(token) -> valid until (ms)

function tokenExpiry(token) {
  try { return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).exp * 1000; } catch { return 0; }
}

// פעולות שלא דורשות כניסה: שחקנים, מסך הקהל, ונעילה בסוף הזמן (שהשרת בודק בעצמו).
const PUBLIC_ACTIONS = new Set(["ping", "public_state", "join", "swap_avatar", "rejoin", "my_result", "submit_answer", "submit_bet"]);
const needsHost = (body) => !PUBLIC_ACTIONS.has(body.action) && !(body.action === "host_lock" && !body.force);

// ---------- בדיקת שאלה לפני שמירה ----------

const QUESTION_FIELDS = "id,text,type,options,correct_option,bet_ranges,bet_text,answer_seconds,bet_seconds,base_points,created_at,updated_at";
const clampInt = (v, min, max, code) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new ApiError(code);
  return n;
};
const cleanText = (v, max) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export function validateQuestion(q) {
  const text = cleanText(q.text, 300);
  if (!text) throw new ApiError("question_text_empty");
  const type = q.type === "knowledge" ? "knowledge" : q.type === "yes_no" ? "yes_no" : null;
  if (!type) throw new ApiError("question_type_bad");
  let options = ["כן", "לא"];
  let correct_option = null;
  if (type === "knowledge") {
    options = (Array.isArray(q.options) ? q.options : []).map((o) => cleanText(o, 80)).filter(Boolean);
    if (options.length < 2 || options.length > 4) throw new ApiError("question_options_bad");
    correct_option = clampInt(q.correct_option, 0, options.length - 1, "question_correct_bad");
  }
  // טווחים: null = אוטומטי לפי מספר השחקנים. אחרת ארבעה טווחים רציפים מ-0, האחרון פתוח.
  let bet_ranges = null;
  if (Array.isArray(q.bet_ranges)) {
    if (q.bet_ranges.length !== 4) throw new ApiError("question_ranges_bad");
    bet_ranges = q.bet_ranges.map((r, i) => ({
      min: clampInt(r?.min, 0, 999, "question_ranges_bad"),
      max: i === 3 ? null : clampInt(r?.max, 0, 999, "question_ranges_bad"),
    }));
    if (bet_ranges[0].min !== 0) throw new ApiError("question_ranges_bad");
    for (let i = 0; i < 3; i++) {
      if (bet_ranges[i].max < bet_ranges[i].min || bet_ranges[i + 1].min !== bet_ranges[i].max + 1) throw new ApiError("question_ranges_bad");
    }
  }
  // ניסוח רשות לכותרת ההימור, למשל "לכמה מכם יש רק שם אחד?". ריק = הכותרת הרגילה.
  const bet_text = cleanText(q.bet_text, 120) || null;
  return {
    text, type, options, correct_option, bet_ranges, bet_text,
    answer_seconds: clampInt(q.answer_seconds ?? 15, 5, 60, "question_seconds_bad"),
    bet_seconds: clampInt(q.bet_seconds ?? 15, 5, 60, "question_seconds_bad"),
    base_points: clampInt(q.base_points ?? 1000, 100, 5000, "question_points_bad"),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cleanId = (id) => { const s = String(id || ""); if (!UUID.test(s)) throw new ApiError("bad_id"); return s; };

async function checkGameInput(name, question_ids) {
  const gameName = cleanText(name, 60);
  if (!gameName) throw new ApiError("game_name_empty");
  const ids = Array.isArray(question_ids) ? question_ids.map(cleanId) : [];
  if (ids.length < 1 || ids.length > 40 || new Set(ids).size !== ids.length) throw new ApiError("game_questions_bad");
  const { data: found } = await db("GET", `questions?id=in.(${ids.join(",")})&select=id`);
  if ((found || []).length !== ids.length) throw new ApiError("game_questions_bad");
  return { gameName, ids };
}

async function insertGame(name, ids, status) {
  for (let i = 0; i < 5; i++) {
    const code = String(randomInt(100000, 1000000));
    const { status: st, data } = await db("POST", "games", { name, code, status, question_ids: ids }, "return=representation");
    if (st !== 409) return { ok: true, code: data[0].code, name: data[0].name, status };
  }
  throw new ApiError("code_generation_failed", 500);
}

// ---------- מצב Demo ----------

const VIRTUAL_NAMES = ["דני", "מיכל", "יוסי", "רותם", "אבי", "שני", "עומר", "תמר", "גיל", "נועם"];
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

// ממלא תשובה או הימור אקראיים לשחקנים הווירטואליים שעוד לא בחרו. הימור: 40% מכוונים לטווח הנכון.
async function fillVirtual(game, q, field) {
  if (!q) return;
  const k = qKey(game.current_index);
  const all = await listPlayers(game.id, SCORE_FIELDS + ",is_virtual");
  const virt = all.filter((p) => p.is_virtual && (p.rounds?.[k]?.[field] === undefined || p.rounds?.[k]?.[field] === null));
  if (!virt.length) return;
  const durMs = (field === "answer" ? q.answer_seconds : q.bet_seconds) * 1000;
  let correctRange = -1;
  if (field === "bet") {
    const truth = all.filter((p) => { const a = p.rounds?.[k]?.answer; return a !== undefined && a !== null && isCorrectAnswer(q, a); }).length;
    correctRange = rangeOf(truth, game.current_round?.ranges);
  }
  const rows = virt.map((p) => {
    let opt;
    if (field === "answer") {
      opt = q.type === "knowledge" ? (Math.random() < 0.55 ? q.correct_option : rnd(0, q.options.length - 1)) : rnd(0, 1);
    } else {
      opt = correctRange >= 0 && Math.random() < 0.4 ? correctRange : rnd(0, Math.max(0, (game.current_round?.ranges || [0]).length - 1));
    }
    const ms = rnd(800, Math.max(1000, durMs - 1000));
    const entry = { ...(p.rounds?.[k] || {}), [field]: opt, [`${field}_at`]: nowIso(), [`${field}_ms`]: ms };
    return { id: p.id, game_id: p.game_id, nickname: p.nickname, token_hash: p.token_hash, rounds: { ...(p.rounds || {}), [k]: entry } };
  });
  await db("POST", "players?on_conflict=id", rows, "resolution=merge-duplicates,return=minimal");
}

const SAMPLE_QUESTIONS = [
  { text: "מי כאן ישן פעם לילה שלם על ערסל?", type: "yes_no" },
  { text: "מי כאן אכל פעם פיצה עם אננס?", type: "yes_no" },
  { text: "מי כאן נולד מחוץ לישראל?", type: "yes_no" },
  { text: "מי כאן יודע לשרוק עם שתי אצבעות?", type: "yes_no" },
  { text: "מי כאן שכח פעם יום הולדת של מישהו קרוב?", type: "yes_no" },
  { text: "מי כאן עלה פעם על במה מול קהל?", type: "yes_no" },
  { text: "מי כאן מעדיף חורף על פני קיץ?", type: "yes_no" },
  { text: "מה עיר הבירה של אוסטרליה?", type: "knowledge", options: ["סידני", "מלבורן", "קנברה", "פרת'"], correct_option: 2 },
  { text: "כמה רגליים יש לעכביש?", type: "knowledge", options: ["6", "8", "10", "12"], correct_option: 1 },
  { text: "איזה כוכב לכת הכי קרוב לשמש?", type: "knowledge", options: ["נוגה", "מאדים", "כוכב חמה", "צדק"], correct_option: 2 },
];

// ---------- AI: חומר לשיחה (Gemini Flash) ----------
// נשלחים רק מספרים וטקסט השאלה. בלי כינויים ובלי מזהים. ראו spec/ARCHITECTURE.md סעיף 4.

const AI_SYSTEM = `אתה עוזר למנחה של שעשועון משפחתי בעברית. השחקנים ענו על שאלה על עצמם, ואז הימרו כמה אנשים בחדר ענו "כן" (או ענו נכון, בשאלת ידע).
תקבל JSON עם הנתונים של הסבב. כתוב 2 או 3 שורות קצרות שהמנחה יכול להגיד בקול, כל שורה עד 120 תווים.
כללים מחייבים:
1. השתמש רק במספרים שמופיעים בקלט. אל תמציא עובדות, אחוזים או מספרים חדשים.
2. אל תנחש מי ענה מה, ואל תזכיר שום אדם או שם.
3. הומור משפחתי ועדין. בלי ללעוג ובלי להביך.
החזר JSON בלבד, במבנה {"lines": ["...", "..."]}.`;

// בודק את תשובת המודל. שורה עם מספר שלא בקלט, או עם כינוי של שחקן, נזרקת.
export function validateLines(raw, input, names = []) {
  const lines = Array.isArray(raw?.lines) ? raw.lines : null;
  if (!lines) return null;
  const allowed = new Set(JSON.stringify(input).match(/\d+/g) || []);
  const clean = lines
    .filter((l) => typeof l === "string")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l && l.length <= 120)
    .filter((l) => !l.includes("%") && (l.match(/\d+/g) || []).every((n) => allowed.has(n)))
    .filter((l) => !names.some((n) => n && l.includes(n)));
  return clean.length >= 2 ? clean.slice(0, 3) : null;
}

// מודל ברירת מחדל: הכינוי "flash-latest" תמיד מצביע על גרסת Flash העדכנית, כך שהקוד לא נשבר כשגוגל מחליפה גרסה.
// אם הוא לא זמין, מנסים מודל קבוע. אפשר לקבוע מודל אחר במשתנה GEMINI_MODEL ב-Vercel.
// הסדר: קודם מודלים מהירים בלי "חשיבה" (שורות קצרות לא צריכות חשיבה, והיא מאטה מאוד).
const GEMINI_MODELS = () => [...new Set([process.env.GEMINI_MODEL, "gemini-flash-lite-latest", "gemini-2.5-flash", "gemini-flash-latest"].filter(Boolean))];
let goodModel = null; // המודל האחרון שעבד. מנסים אותו ראשון.

// כיבוי או צמצום של "חשיבה", לפי דור המודל.
function thinkingFor(model) {
  if (/2\.5/.test(model)) return { thinkingBudget: 0 };
  if (/gemini-3|latest/.test(model)) return { thinkingLevel: "low" };
  return undefined;
}

async function callGemini(model, input, thinking = true) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  const tc = thinking ? thinkingFor(model) : undefined;
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: AI_SYSTEM }] },
        contents: [{ role: "user", parts: [{ text: JSON.stringify(input) }] }],
        generationConfig: {
          temperature: 0.9, maxOutputTokens: 2048, responseMimeType: "application/json",
          responseSchema: { type: "OBJECT", properties: { lines: { type: "ARRAY", items: { type: "STRING" } } }, required: ["lines"] },
          ...(tc ? { thinkingConfig: tc } : {}),
        },
      }),
    });
    if (!r.ok) {
      const body = await r.text();
      let status = "";
      try { status = JSON.parse(body)?.error?.status || ""; } catch {}
      console.error("gemini", model, r.status, body.slice(0, 300));
      return { error: r.status === 429 ? "ai_rate_limited" : "ai_unavailable", detail: `${model}: HTTP ${r.status} ${status}`.trim(), http: r.status };
    }
    const data = await r.json();
    const text = data?.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text || "").join("") || "";
    const why = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || "";
    try { return { raw: JSON.parse(text), model }; } catch { return { error: "ai_bad_format", detail: `${model}: ${why || "empty"}` }; }
  } catch (e) {
    console.error("gemini", model, e.name);
    return { error: "ai_unavailable", detail: `${model}: ${e.name === "AbortError" ? "timeout" : "network"}`, timeout: e.name === "AbortError" };
  } finally {
    clearTimeout(timer);
  }
}

async function askGemini(input) {
  if (!process.env.GEMINI_API_KEY) return { error: "ai_not_configured" };
  const started = Date.now();
  const models = goodModel ? [goodModel, ...GEMINI_MODELS().filter((m) => m !== goodModel)] : GEMINI_MODELS();
  let last = null;
  for (const model of models) {
    if (Date.now() - started > 25000) break; // לא לחרוג מזמן הריצה של הפונקציה
    let r = await callGemini(model, input);
    if (r.http === 400) r = await callGemini(model, input, false); // הגדרת "חשיבה" לא נתמכת במודל: בלעדיה
    if (r.error === "ai_rate_limited") { await new Promise((res) => setTimeout(res, 2500)); r = await callGemini(model, input); }
    if (!r.error) { goodModel = model; return r; }
    last = r;
    // מודל לא קיים, לא נתמך, איטי מדי או עמוס: מנסים את הבא. מפתח שגוי (401/403): עוצרים.
    if (r.http === 401 || r.http === 403) break;
  }
  return last;
}

// הקלט למודל: מספרים בלבד, וטקסט השאלה.
function talkingInput(q, round, rows) {
  const answers = q.options.map(() => 0);
  rows.forEach((r) => { const a = r.rounds?.[round.k]?.answer; if (a !== undefined && a !== null && answers[a] !== undefined) answers[a]++; });
  return {
    question: String(q.text).slice(0, 300),
    type: q.type === "knowledge" ? "ידע" : "כן/לא",
    players: rows.length,
    answers: q.options.map((label, i) => ({ option: label, count: answers[i] })),
    ...(q.type === "knowledge" ? { correct_option: q.options[q.correct_option] } : {}),
    truth: round.truth,
    bets: (round.ranges || []).map((r, i) => ({ range: r.max === null ? `${r.min}+` : r.min === r.max ? `${r.min}` : `${r.min}-${r.max}`, count: round.bets?.[i] ?? 0 })),
    correct_range: round.ranges?.[round.correct_range] ? (round.ranges[round.correct_range].max === null ? `${round.ranges[round.correct_range].min}+` : `${round.ranges[round.correct_range].min}-${round.ranges[round.correct_range].max}`) : null,
    winners: round.winners,
  };
}

// עשרה קלטים קבועים לבדיקה. מתועדים ב-ai-tests.md.
export const AI_TESTS = [
  { question: "מי כאן ישן פעם לילה שלם על ערסל?", type: "כן/לא", players: 12, answers: [{ option: "כן", count: 4 }, { option: "לא", count: 8 }], truth: 4, bets: [{ range: "0-3", count: 3 }, { range: "4-7", count: 6 }, { range: "8-11", count: 2 }, { range: "12+", count: 1 }], correct_range: "4-7", winners: 6 },
  { question: "מי כאן אכל פעם פיצה עם אננס?", type: "כן/לא", players: 20, answers: [{ option: "כן", count: 17 }, { option: "לא", count: 3 }], truth: 17, bets: [{ range: "0-5", count: 2 }, { range: "6-11", count: 9 }, { range: "12-17", count: 7 }, { range: "18+", count: 2 }], correct_range: "12-17", winners: 7 },
  { question: "מי כאן נולד מחוץ לישראל?", type: "כן/לא", players: 8, answers: [{ option: "כן", count: 0 }, { option: "לא", count: 8 }], truth: 0, bets: [{ range: "0-2", count: 1 }, { range: "3-4", count: 4 }, { range: "5-6", count: 3 }, { range: "7+", count: 0 }], correct_range: "0-2", winners: 1 },
  { question: "מי כאן יודע לשרוק עם שתי אצבעות?", type: "כן/לא", players: 30, answers: [{ option: "כן", count: 30 }, { option: "לא", count: 0 }], truth: 30, bets: [{ range: "0-7", count: 5 }, { range: "8-15", count: 15 }, { range: "16-23", count: 10 }, { range: "24+", count: 0 }], correct_range: "24+", winners: 0 },
  { question: "מה עיר הבירה של אוסטרליה?", type: "ידע", players: 15, answers: [{ option: "סידני", count: 9 }, { option: "מלבורן", count: 2 }, { option: "קנברה", count: 3 }, { option: "פרת'", count: 1 }], correct_option: "קנברה", truth: 3, bets: [{ range: "0-3", count: 4 }, { range: "4-7", count: 8 }, { range: "8-11", count: 2 }, { range: "12+", count: 1 }], correct_range: "0-3", winners: 4 },
  { question: "כמה רגליים יש לעכביש?", type: "ידע", players: 10, answers: [{ option: "6", count: 3 }, { option: "8", count: 7 }, { option: "10", count: 0 }, { option: "12", count: 0 }], correct_option: "8", truth: 7, bets: [{ range: "0-2", count: 0 }, { range: "3-5", count: 2 }, { range: "6-8", count: 6 }, { range: "9+", count: 2 }], correct_range: "6-8", winners: 6 },
  { question: "מי כאן שכח פעם יום הולדת של מישהו קרוב?", type: "כן/לא", players: 25, answers: [{ option: "כן", count: 13 }, { option: "לא", count: 12 }], truth: 13, bets: [{ range: "0-6", count: 8 }, { range: "7-13", count: 10 }, { range: "14-20", count: 5 }, { range: "21+", count: 2 }], correct_range: "7-13", winners: 10 },
  { question: "מי כאן עלה פעם על במה מול קהל?", type: "כן/לא", players: 5, answers: [{ option: "כן", count: 5 }, { option: "לא", count: 0 }], truth: 5, bets: [{ range: "0-1", count: 0 }, { range: "2-3", count: 2 }, { range: "4-5", count: 3 }, { range: "6+", count: 0 }], correct_range: "4-5", winners: 3 },
  { question: "איזה כוכב לכת הכי קרוב לשמש?", type: "ידע", players: 40, answers: [{ option: "נוגה", count: 10 }, { option: "מאדים", count: 6 }, { option: "כוכב חמה", count: 22 }, { option: "צדק", count: 2 }], correct_option: "כוכב חמה", truth: 22, bets: [{ range: "0-10", count: 6 }, { range: "11-21", count: 20 }, { range: "22-32", count: 12 }, { range: "33+", count: 2 }], correct_range: "22-32", winners: 12 },
  { question: "מי כאן מעדיף חורף על פני קיץ?", type: "כן/לא", players: 50, answers: [{ option: "כן", count: 21 }, { option: "לא", count: 29 }], truth: 21, bets: [{ range: "0-12", count: 9 }, { range: "13-25", count: 25 }, { range: "26-38", count: 14 }, { range: "39+", count: 2 }], correct_range: "13-25", winners: 25 },
];

// ---------- פעולות ----------

const actions = {
  async ping() {
    return { ok: true, time: nowIso() };
  },

  // ---------- מאגר שאלות ----------

  async host_questions() {
    const { data } = await db("GET", `questions?select=${QUESTION_FIELDS}&order=created_at.desc`);
    return { ok: true, questions: data || [] };
  },

  async host_question_save({ question, context }) {
    const clean = validateQuestion(question || {});
  // עריכה של שאלה שכבר משמשת משחק אחר לא משנה את המקור: נשמרת שאלה חדשה, והמקור נשאר במשחקים האחרים.
  // context = קוד המשחק השמור שבעריכה. שימוש באותו משחק לא נחשב "משחק אחר".
    if (question?.id) {
      const id = cleanId(question.id);
      const { data: users } = await db("GET", `games?question_ids=cs.${encodeURIComponent(JSON.stringify([id]))}&select=code`);
      const others = (users || []).filter((g) => g.code !== cleanCode(context));
      if (others.length) {
        const { data } = await db("POST", "questions", clean, "return=representation");
        return { ok: true, question: data[0], copied: true, replaced_id: id };
      }
      const { data } = await db("PATCH", `questions?id=eq.${id}`, { ...clean, updated_at: nowIso() }, "return=representation");
      if (!data?.length) throw new ApiError("question_not_found", 404);
      qCache.delete(id);
      return { ok: true, question: data[0], copied: false };
    }
    const { data } = await db("POST", "questions", clean, "return=representation");
    return { ok: true, question: data[0] };
  },

  async host_question_delete({ id }) {
    const qid = cleanId(id);
    const { data: used } = await db("GET", `games?status=in.(lobby,live)&question_ids=cs.${encodeURIComponent(JSON.stringify([qid]))}&select=id&limit=1`);
    if (used?.length) throw new ApiError("question_in_use", 409);
    await db("DELETE", `questions?id=eq.${qid}`);
    return { ok: true };
  },

  // ---------- משחקים ----------

  // כל המשחקים: "draft" = משחק שמור בספרייה (תבנית שאפשר להפעיל שוב ושוב). השאר = הפעלות.
  async host_games() {
    const { data } = await db("GET", "games?select=name,code,status,question_ids,current_index,created_at&order=created_at.desc&limit=100");
    return { ok: true, games: (data || []).map((g) => ({ name: g.name, code: g.code, status: g.status, question_ids: g.question_ids || [], total: (g.question_ids || []).length, index: g.current_index, created_at: g.created_at })) };
  },

  // יוצר משחק. save=true שומר בספרייה בלבד. אחרת פותח הפעלה חדשה עם קוד, במצב Lobby.
  async host_create_game({ name, question_ids, save }) {
    const { gameName, ids } = await checkGameInput(name, question_ids);
    return insertGame(gameName, ids, save ? "draft" : "lobby");
  },

  // עריכת משחק שמור בספרייה: שם ושאלות.
  async host_game_update({ code, name, question_ids }) {
    const game = await getGame(code);
    if (game.status !== "draft") throw new ApiError("game_not_draft", 409);
    const { gameName, ids } = await checkGameInput(name, question_ids);
    await db("PATCH", `games?id=eq.${game.id}`, { name: gameName, question_ids: ids });
    return { ok: true, code: game.code, name: gameName };
  },

  // הפעלה של משחק מהספרייה (או הפעלה חוזרת של משחק קודם): עותק חדש עם קוד חדש, במצב Lobby.
  // as="draft" שומר עותק בספרייה במקום להפעיל.
  async host_launch({ code, as }) {
    const game = await getGame(code);
    const ids = (game.question_ids || []).map(String);
    const { data: found } = await db("GET", `questions?id=in.(${ids.join(",")})&select=id`);
    const alive = ids.filter((id) => (found || []).some((q) => q.id === id));
    if (!alive.length) throw new ApiError("game_questions_bad");
    return insertGame(game.name, alive, as === "draft" ? "draft" : "lobby");
  },

  // ניקוי היסטוריה: מוחק את כל ההפעלות (וכל נתוני השחקנים שלהן), חוץ מהמשחק שפתוח עכשיו בקונסולה. לא נוגע בספרייה ובמאגר.
  // שומרים רק משחק פעיל (Lobby או חי) שפתוח בקונסולה. משחק שהסתיים נמחק גם אם הוא פתוח.
  async host_clear_history({ keep }) {
    const k = cleanCode(keep);
    let kept = null;
    if (k.length === 6) {
      const { data: g } = await db("GET", `games?code=eq.${k}&select=code,status&limit=1`);
      if (g?.[0] && (g[0].status === "lobby" || g[0].status === "live")) kept = k;
    }
    const { status, data } = await db("DELETE", `games?status=in.(lobby,live,ended)${kept ? `&code=neq.${kept}` : ""}&select=id`, undefined, "return=representation");
    // 409 = המסד סירב למחוק (למשל קישור מטבלה אחרת). לא מדווחים "הצלחה" במקרה כזה.
    if (status === 409) { console.error("clear_history", JSON.stringify(data)); throw new ApiError("clear_failed", 409); }
    const { data: left } = await db("GET", `games?status=in.(lobby,live,ended)&select=id`);
    return { ok: true, deleted: Array.isArray(data) ? data.length : 0, left: (left || []).length, kept };
  },

  // מסך "אלופים נוספים" במסך הקהל: מוצג רק כשהמנחה לוחץ. show=false חוזר לפודיום.
  async host_show_awards({ code, show }) {
    const game = await getGame(code);
    if (game.status !== "ended") throw new ApiError("game_not_ended", 409);
    let round = game.current_round || {};
    // משחק שהסתיים לפני העדכון: מחשבים את האלופים עכשיו.
    if (!round.awards) round = { ...round, awards: await computeAwards(game) };
    const { data } = await db("PATCH", `games?id=eq.${game.id}`, { current_round: { ...round, show_awards: show !== false } }, "return=representation");
    const next = data?.[0] ? { ...game, ...data[0] } : game;
    await announce(next, null);
    return { ok: true, state: publicView(next, null) };
  },

  // צלילים במסך הקהל: המנחה מפעיל ומכבה מהקונסולה. נשמר במשחק, כך שגם מסך שנפתח מחדש יודע.
  async host_sound({ code, on }) {
    const game = await getGame(code);
    const sound = on !== false;
    await db("PATCH", `games?id=eq.${game.id}`, { settings: { ...(game.settings || {}), sound } });
    await broadcast(game.code, "sound", { on: sound }, true);
    return { ok: true, sound };
  },

  // מחיקה: משחק שמור בספרייה, או הפעלה שהסתיימה (יחד עם נתוני השחקנים שלה).
  async host_game_delete({ code }) {
    const game = await getGame(code);
    if (game.status === "lobby" || game.status === "live") throw new ApiError("game_active", 409);
    await db("DELETE", `games?id=eq.${game.id}`);
    return { ok: true };
  },

  // "מי ענה מה" בשאלה הנוכחית. רק למנחה המחובר.
  async host_answers({ code }) {
    const game = await getGame(code);
    const q = await getQuestion(game);
    const players = await listPlayers(game.id, "id,nickname,rounds,total_score,correct_count,total_bet_ms,rank,prev_rank");
    const k = qKey(game.current_index);
    const list = rankPlayers(players.map((p) => ({ ...p, total_score: p.total_score || 0, correct_count: p.correct_count || 0, total_bet_ms: p.total_bet_ms || 0 })));
    const rows = list.map((p) => {
      const e = p.rounds?.[k] || {};
      return {
        nickname: p.nickname, av: avOf(p), rank: p.rank, prev_rank: p.prev_rank ?? null, score: p.total_score, correct: p.correct_count,
        answer: e.answer ?? null, bet: e.bet ?? null, answer_ms: e.answer_ms ?? null, bet_ms: e.bet_ms ?? null,
        points: e.points ?? null, right: e.points !== undefined ? !!e.correct : null,
      };
    });
    const truth = q ? rows.filter((r) => r.answer !== null && isCorrectAnswer(q, r.answer)).length : 0;
    return {
      ok: true, index: game.current_index,
      question: q ? { text: q.text, type: q.type, options: q.options, correct_option: q.correct_option } : null,
      truth, rows,
    };
  },

  // סוגר את הכניסה ומכין את השאלה הראשונה.
  async host_start({ code }) {
    const game = await getGame(code);
    if (game.status !== "lobby") return { ok: true, state: publicView(game, await getQuestion(game)) };
    const players = await listPlayers(game.id);
    const { data } = await db("PATCH", `games?id=eq.${game.id}&status=eq.lobby`, {
      status: "live", started_at: nowIso(), player_count_at_start: players.length,
      current_index: 0, phase: "question_ready", current_round: {}, phase_ends_at: null,
    }, "return=representation");
    const g = data?.[0] ? { ...game, ...data[0] } : game;
    await broadcast(g.code, "game_started", { count: players.length });
    await announce(g, await getQuestion(g));
    return { ok: true, state: publicView(g, null) };
  },

  // מעבר לשלב הבא. to = השלב המבוקש.
  async host_phase({ code, to }) {
    let game = await getGame(code);
    if (game.status !== "live") throw new ApiError("game_not_live", 409);
    const q = await getQuestion(game);
    if (!q) throw new ApiError("no_question", 409);
    const now = Date.now();
    let next = null;

    if (to === "answering" && game.phase === "question_ready") {
      next = await transition(game, "question_ready", {
        phase: "answering", phase_started_at: new Date(now).toISOString(),
        phase_ends_at: new Date(now + q.answer_seconds * 1000).toISOString(), current_round: {}, paused_remaining_ms: null,
      });
    } else if (to === "betting" && game.phase === "answering_ended") {
      // הטווחים נקבעים לפי מספר השחקנים שבמשחק ברגע פתיחת ההימור, בכל שאלה מחדש.
      const n = (await listPlayers(game.id, "id")).length;
      const ranges = roundRanges(q, n);
      next = await transition(game, "answering_ended", {
        phase: "betting", phase_started_at: new Date(now).toISOString(),
        phase_ends_at: new Date(now + q.bet_seconds * 1000).toISOString(), paused_remaining_ms: null,
        current_round: { ...game.current_round, ranges, n },
      });
    } else if (to === "reveal_bets" && game.phase === "betting_ended") {
      const players = await listPlayers(game.id, "id,rounds");
      const k = qKey(game.current_index);
      const bets = (game.current_round.ranges || [0, 0, 0, 0]).map(() => 0);
      for (const p of players) { const b = p.rounds?.[k]?.bet; if (b !== undefined && b !== null && b < bets.length) bets[b]++; }
      next = await transition(game, "betting_ended", { phase: "reveal_bets", phase_ends_at: null, current_round: { ...game.current_round, bets } });
    } else if (to === "reveal_truth" && game.phase === "reveal_bets") {
      const players = await listPlayers(game.id, SCORE_FIELDS);
      const k = qKey(game.current_index);
      const truth = players.filter((p) => { const a = p.rounds?.[k]?.answer; return a !== undefined && a !== null && isCorrectAnswer(q, a); }).length;
      const ranges = game.current_round.ranges;
      const correct_range = rangeOf(truth, ranges);
      const won = players.filter((p) => p.rounds?.[k]?.bet === correct_range)
        .sort((a, b) => (a.rounds[k].bet_ms ?? 0) - (b.rounds[k].bet_ms ?? 0));
      const winners = won.length;
      // "מי צדק?": עד 12 הראשונים, מהמהיר לאיטי.
      const winners_list = won.slice(0, 12).map((p) => ({ nickname: p.nickname, av: avOf(p) }));
      const { top } = await scoreRound(game, q, correct_range, players);
      next = await transition(game, "reveal_bets", { phase: "reveal_truth", current_round: { ...game.current_round, truth, correct_range, winners, winners_list, top, of: players.length } });
    } else if (to === "leaderboard" && game.phase === "reveal_truth") {
      next = await transition(game, "reveal_truth", { phase: "leaderboard" });
    } else if (to === "next" && (game.phase === "leaderboard" || game.phase === "reveal_truth")) {
      const last = game.current_index + 1 >= (game.question_ids || []).length;
      const awards = last ? await computeAwards(game) : null;
      const { data } = await db("PATCH", `games?id=eq.${game.id}&phase=eq.${game.phase}&current_index=eq.${game.current_index}`,
        last ? { status: "ended", ended_at: nowIso(), phase_ends_at: null, current_round: { ...(game.current_round || {}), awards } }
             : { current_index: game.current_index + 1, phase: "question_ready", current_round: {}, phase_ends_at: null },
        "return=representation");
      if (data?.[0]) next = { ...game, ...data[0] };
    } else {
      throw new ApiError("bad_transition", 409);
    }

    if (!next) { game = await getGame(code); return { ok: true, state: publicView(game, await getQuestion(game)) }; }
    const nq = next.current_index === game.current_index ? q : await getQuestion(next);
    await announce(next, nq);
    return { ok: true, state: publicView(next, nq) };
  },

  // מוסיף למאגר את שאלות הדוגמה שעוד לא קיימות בו (לפי הטקסט). בטוח ללחוץ שוב.
  async host_seed_samples() {
    const { data } = await db("GET", "questions?select=text");
    const have = new Set((data || []).map((q) => q.text));
    const add = SAMPLE_QUESTIONS.filter((q) => !have.has(q.text)).map((q) => validateQuestion(q));
    if (add.length) await db("POST", "questions", add, "return=minimal");
    return { ok: true, added: add.length };
  },

  // Demo: הפעלה חדשה במצב Lobby, עם 5 עד 10 שחקנים וירטואליים. טלפונים אמיתיים יכולים להצטרף לצידם.
  // source = קוד של משחק מהספרייה, או "bank" לעד 15 השאלות האחרונות במאגר.
  async host_demo({ source, count }) {
    const n = clampInt(count ?? 8, 5, 10, "demo_count_bad");
    let name = "Demo", ids;
    if (source && source !== "bank") {
      const g = await getGame(source);
      name = `Demo · ${g.name}`;
      ids = (g.question_ids || []).map(String);
    } else {
      const { data } = await db("GET", "questions?select=id&order=created_at.desc&limit=15");
      ids = (data || []).map((q) => q.id).reverse();
    }
    if (!ids.length) throw new ApiError("game_questions_bad");
    const made = await insertGame(cleanText(name, 60), ids, "lobby");
    const game = await getGame(made.code);
    await db("PATCH", `games?id=eq.${game.id}`, { settings: { ...(game.settings || {}), demo: true } });
    const taken = [];
    const rows = VIRTUAL_NAMES.slice(0, n).map((nick) => {
      const av = pickAvatar(taken);
      taken.push({ rounds: { av } });
      return { game_id: game.id, nickname: nick + " 🤖", token_hash: sha256(randomBytes(16).toString("hex")), is_virtual: true, rounds: { av } };
    });
    await db("POST", "players", rows, "return=minimal");
    return { ok: true, code: made.code, name: made.name };
  },

  // ---------- שליטה בזמן: השהיה, המשך, ועוד שניות ----------

  async host_pause({ code }) {
    const game = await getGame(code);
    if (game.status !== "live" || !["answering", "betting"].includes(game.phase)) throw new ApiError("no_timer", 409);
    if (game.paused_remaining_ms !== null && game.paused_remaining_ms !== undefined) return { ok: true, state: publicView(game, await getQuestion(game)) };
    const remaining = Math.max(0, Date.parse(game.phase_ends_at) - Date.now());
    if (remaining <= 0) throw new ApiError("time_up", 409);
    const total = Date.parse(game.phase_ends_at) - Date.parse(game.phase_started_at);
    const next = await transition(game, game.phase, { paused_remaining_ms: remaining, current_round: { ...game.current_round, pause_total_ms: total } });
    return finishTimeChange(code, next);
  },

  async host_resume({ code }) {
    const game = await getGame(code);
    if (game.paused_remaining_ms === null || game.paused_remaining_ms === undefined) return { ok: true, state: publicView(game, await getQuestion(game)) };
    const ends = Date.now() + game.paused_remaining_ms;
    const total = game.current_round?.pause_total_ms || game.paused_remaining_ms;
    // מזיזים גם את זמן ההתחלה, כדי שזמן ההשהיה לא ייחשב לזמן התגובה של השחקנים.
    const next = await transition(game, game.phase, {
      paused_remaining_ms: null, phase_ends_at: new Date(ends).toISOString(), phase_started_at: new Date(ends - total).toISOString(),
    });
    return finishTimeChange(code, next);
  },

  async host_add_time({ code, seconds }) {
    const add = Number(seconds) === 10 ? 10_000 : 5_000;
    const game = await getGame(code);
    if (game.status !== "live" || !["answering", "betting"].includes(game.phase)) throw new ApiError("no_timer", 409);
    const paused = game.paused_remaining_ms !== null && game.paused_remaining_ms !== undefined;
    const patch = paused
      ? { paused_remaining_ms: game.paused_remaining_ms + add, current_round: { ...game.current_round, pause_total_ms: (game.current_round?.pause_total_ms || 0) + add } }
      : { phase_ends_at: new Date(Math.max(Date.now(), Date.parse(game.phase_ends_at)) + add).toISOString() };
    const next = await transition(game, game.phase, patch);
    return finishTimeChange(code, next);
  },

  // חומר לשיחה למנחה אחרי חשיפת האמת. בכשל: lines=null, והקונסולה מציגה מספרים בלבד.
  async host_talking_points({ code }) {
    const game = await getGame(code);
    if (game.status !== "live" || phaseAt(game.phase) < phaseAt("reveal_truth")) throw new ApiError("too_early", 409);
    const q = await getQuestion(game);
    const players = await listPlayers(game.id, "nickname,rounds");
    const input = talkingInput(q, { ...game.current_round, k: qKey(game.current_index) }, players);
    console.log("ai_input", JSON.stringify(input)); // ביומן: אפשר לוודא שאין כינויים
    const r = await askGemini(input);
    const lines = r.raw ? validateLines(r.raw, input, players.map((p) => p.nickname)) : null;
    return { ok: true, lines, error: lines ? undefined : r.error || "ai_rejected", detail: r.detail, input };
  },

  // בדיקת ה-AI: מריץ קלט אחד מתוך 10 הקלטים הקבועים (i = 0..9) ומחזיר אם עבר.
  async host_ai_test({ i }) {
    const n = clampInt(i, 0, AI_TESTS.length - 1, "bad_test");
    const input = AI_TESTS[n];
    const r = await askGemini(input);
    const lines = r.raw ? validateLines(r.raw, input) : null;
    return { ok: true, i: n, question: input.question, pass: !!lines, lines, raw: r.raw?.lines || null, model: r.model, error: lines ? undefined : r.error || "ai_rejected", detail: r.detail };
  },

  // סיום המשחק בכל רגע. הניקוד עד עכשיו נשמר, והדירוג הסופי מוצג.
  async host_end({ code }) {
    const game = await getGame(code);
    if (game.status === "ended") return { ok: true, state: publicView(game, null) };
    if (game.status !== "live" && game.status !== "lobby") throw new ApiError("game_not_live", 409);
    const players = await listPlayers(game.id, "id,nickname,rounds,total_score,correct_count,total_bet_ms,rank,prev_rank");
    const ranked = rankPlayers(players.map((p) => ({ ...p, total_score: p.total_score || 0, correct_count: p.correct_count || 0, total_bet_ms: p.total_bet_ms || 0 })));
    const top = ranked.slice(0, 4).map((p) => ({ nickname: p.nickname, av: avOf(p), score: p.total_score, rank: p.rank, prev_rank: p.prev_rank ?? null }));
    const { data } = await db("PATCH", `games?id=eq.${game.id}&status=in.(lobby,live)`,
      { status: "ended", ended_at: nowIso(), phase_ends_at: null, current_round: { ...(game.current_round || {}), top, of: ranked.length, awards: await computeAwards(game) } }, "return=representation");
    const next = data?.[0] ? { ...game, ...data[0] } : await getGame(code);
    await announce(next, null);
    return { ok: true, state: publicView(next, null) };
  },

  // נעילת שלב בסוף הזמן. נקרא מהקונסולה ומגיבוי במסך הקהל. Idempotent.
  // force = נעילה מוקדמת בלחיצת המנחה, ודורשת כניסה.
  async host_lock({ code, force }) {
    const game = await getGame(code);
    const map = { answering: "answering_ended", betting: "betting_ended" };
    const to = map[game.phase];
    if (game.status !== "live" || !to) return { ok: true, locked: false };
    const ends = Date.parse(game.phase_ends_at || 0);
    if (!force && game.paused_remaining_ms !== null && game.paused_remaining_ms !== undefined) return { ok: true, locked: false, paused: true };
    if (!force && Date.now() < ends - 300) return { ok: true, locked: false, too_early: true };
    // במשחק Demo: השחקנים הווירטואליים "עונים" רגע לפני הנעילה.
    if (game.settings?.demo) await fillVirtual(game, await getQuestion(game), game.phase === "answering" ? "answer" : "bet");
    const next = await transition(game, game.phase, { phase: to, phase_ends_at: new Date(Math.min(Date.now(), ends)).toISOString(), paused_remaining_ms: null });
    if (next) await announce(next, await getQuestion(next));
    return { ok: true, locked: !!next };
  },

  async public_state({ code }) {
    const game = await getGame(code);
    if (game.status === "draft") throw new ApiError("game_not_found", 404);
    // הדמויות נחוצות רק בהמתנה; בזמן המשחק לא מושכים את כל ה-rounds בכל רענון.
    const live = game.status === "live";
    const [players, q, answered, bet_count] = await Promise.all([
      listPlayers(game.id, game.status === "lobby" ? "id,nickname,joined_at,rounds" : "id,nickname,joined_at"),
      getQuestion(game),
      live ? countSubmitted(game, "answer") : null,
      live ? countSubmitted(game, "bet") : null,
    ]);
    const extra = { count: players.length };
    if (live) { extra.answered = answered; extra.bet_count = bet_count; }
    return {
      ok: true,
      game: { name: game.name, code: game.code, status: game.status },
      count: players.length,
      players: players.map((p) => ({ nickname: p.nickname, av: avOf(p) })),
      max: MAX_PLAYERS,
      state: publicView(game, q, extra),
    };
  },

  async join({ code, nickname }) {
    const nick = cleanNickname(nickname);
    const game = await getGame(code);
    if (game.status === "draft") throw new ApiError("game_not_found", 404);
    if (game.status !== "lobby") throw new ApiError("game_started", 409);

    const before = await listPlayers(game.id, "id,joined_at,rounds");
    if (before.length >= MAX_PLAYERS) throw new ApiError("game_full", 409);

    const token = randomBytes(24).toString("base64url");
    const firstAv = pickAvatar(before);
    const { status, data } = await db("POST", "players", { game_id: game.id, nickname: nick, token_hash: sha256(token), rounds: { av: firstAv, av_orig: firstAv } }, "return=representation");
    if (status === 409) throw new ApiError("nickname_taken", 409);
    const me = data[0];

    const after = await listPlayers(game.id, "id,joined_at");
    const pos = after.findIndex((p) => p.id === me.id);
    if (pos >= MAX_PLAYERS) {
      await db("DELETE", `players?id=eq.${me.id}`);
      throw new ApiError("game_full", 409);
    }
    const settled = await settleAvatar(game, me.id);
    const av = avOf(settled) ?? firstAv;

    await broadcast(game.code, "player_joined", { nickname: nick, av, count: after.length }, true);
    return { ok: true, token, nickname: nick, av, swapped: false, original: true, game: { name: game.name, code: game.code, status: game.status }, count: after.length };
  },

  // לחיצה ראשונה: דמות חדשה. כל לחיצה אחרי זה מחליפה בין הדמות המקורית לחדשה. רק לפני שהמשחק מתחיל.
  async swap_avatar({ code, token }) {
    const game = await getGame(code);
    if (game.status !== "lobby") throw new ApiError("game_started", 409);
    const me = await getPlayer(game, token);
    const r = me.rounds || {};
    const cur = avOf(me);
    let rounds;
    if (Number.isInteger(r.av_new) && Number.isInteger(r.av_orig)) {
      rounds = { ...r, av: cur === r.av_orig ? r.av_new : r.av_orig };
    } else {
      const others = (await listPlayers(game.id, "id,rounds")).filter((p) => p.id !== me.id);
      const orig = Number.isInteger(r.av_orig) ? r.av_orig : cur;
      const av = pickAvatar(others, orig === null ? [] : [orig % AVATARS]);
      rounds = { ...r, av, av_orig: orig, av_new: av, av_swapped: true };
    }
    await db("PATCH", `players?id=eq.${me.id}`, { rounds });
    const fresh = !Number.isInteger(r.av_new);
    const settled = fresh ? await settleAvatar(game, me.id, { swapping: true }) : { rounds };
    const av = avOf(settled);
    const sr = settled.rounds || rounds;
    await broadcast(game.code, "player_avatar", { nickname: me.nickname, av }, true);
    return { ok: true, av, swapped: true, original: av === sr.av_orig };
  },

  async rejoin({ code, token }) {
    const { game, me } = await getGameAndPlayer(code, token);
    const [players, q] = await Promise.all([listPlayers(game.id, "id"), getQuestion(game)]);
    const mine = me.rounds?.[qKey(game.current_index)] || {};
    return {
      ok: true, nickname: me.nickname, av: avOf(me), swapped: !!me.rounds?.av_swapped, original: !Number.isInteger(me.rounds?.av_orig) || avOf(me) === me.rounds.av_orig, score: me.total_score || 0, rank: me.rank ?? null,
      game: { name: game.name, code: game.code, status: game.status }, count: players.length,
      state: publicView(game, q),
      mine: { answer: mine.answer ?? null, bet: mine.bet ?? null },
    };
  },

  // התוצאה האישית של השחקן בסבב הנוכחי. זמינה רק אחרי חשיפת האמת.
  async my_result({ code, token }) {
    const { game, me } = await getGameAndPlayer(code, token);
    const open = game.status === "ended" || phaseAt(game.phase) >= phaseAt("reveal_truth");
    const e = open ? me.rounds?.[qKey(game.current_index)] : null;
    return {
      ok: true, index: game.current_index, total: me.total_score || 0, rank: me.rank ?? null, prev_rank: me.prev_rank ?? null,
      of: game.current_round?.of ?? null,
      round: e && e.points !== undefined ? { correct: !!e.correct, points: e.points, base: e.base, bonus: e.bonus, bet: e.bet ?? null } : null,
    };
  },

  async submit_answer({ code, token, option }) {
    return submit(code, token, "answer", "answering", option);
  },

  async submit_bet({ code, token, option }) {
    return submit(code, token, "bet", "betting", option);
  },
};

// שמירת תשובה או הימור: פעם אחת בלבד, רק בשלב הנכון ורק לפני זמן הסיום של השרת.
async function submit(code, token, field, phase, option) {
  const { game, me } = await getGameAndPlayer(code, token, { required: false });
  if (game.status !== "live" || game.phase !== phase) throw new ApiError("phase_closed", 409);
  const now = Date.now();
  const paused = game.paused_remaining_ms !== null && game.paused_remaining_ms !== undefined;
  if (!paused && now > Date.parse(game.phase_ends_at)) throw new ApiError("time_up", 409);

  const q = field === "answer" ? await getQuestion(game) : null;
  const max = field === "bet" ? (game.current_round?.ranges || []).length || 4 : (q.options || []).length;
  const opt = Number(option);
  if (!Number.isInteger(opt) || opt < 0 || opt >= max) throw new ApiError("bad_option");
  if (!me) throw new ApiError("player_not_found", 404);

  const k = qKey(game.current_index);
  if (me.rounds?.[k]?.[field] !== undefined && me.rounds?.[k]?.[field] !== null) return { ok: true, already: true, option: me.rounds[k][field] };

  const entry = { ...(me.rounds?.[k] || {}), [field]: opt, [`${field}_at`]: new Date(now).toISOString(), [`${field}_ms`]: now - Date.parse(game.phase_started_at) };
  const rounds = { ...(me.rounds || {}), [k]: entry };
  // עדכון מותנה: רק אם השדה עדיין ריק. לחיצה כפולה לא תיכתב פעמיים.
  const { data } = await db("PATCH", `players?id=eq.${me.id}&rounds->${k}->>${field}=is.null&select=id`, { rounds }, "return=representation");
  if (!data?.length) return { ok: true, already: true };

  const n = await countSubmitted(game, field);
  await broadcast(game.code, "counts", field === "answer" ? { answered: n } : { bet_count: n }, true);
  return { ok: true, option: opt };
}

// ---------- נקודת הכניסה ----------

export default async function handler(req, res) {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return send(res, 405, { ok: false, error: "method_not_allowed" });

  const origin = req.headers.origin;
  if (origin && origin !== process.env.ALLOWED_ORIGIN) {
    return send(res, 403, { ok: false, error: "origin_not_allowed" });
  }

  const body = typeof req.body === "string" ? safeParse(req.body) : req.body || {};
  if (JSON.stringify(body).length > MAX_BODY_CHARS) return send(res, 413, { ok: false, error: "too_large" });

  const fn = Object.hasOwn(actions, body.action) ? actions[body.action] : null;
  if (!fn) return send(res, 400, { ok: false, error: "unknown_action" });

  const tm = { calls: 0, db: 0, t0: Date.now() };
  try {
    return await timing.run(tm, async () => {
      if (needsHost(body)) await requireHost(req);
      const out = await fn(body);
      return send(res, 200, { ...out, _t: { ms: Date.now() - tm.t0, db: tm.db, calls: tm.calls } });
    });
  } catch (e) {
    if (e instanceof ApiError) return send(res, e.status, { ok: false, error: e.code });
    console.error(body.action, e);
    return send(res, 500, { ok: false, error: "server_error" });
  }
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return {}; }
}
