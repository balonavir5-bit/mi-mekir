// הפונקציה היחידה של המשחק. ראו spec/ARCHITECTURE.md, סעיף "לוגיקה".
// המפתחות נקראים ממשתני הסביבה של Vercel בלבד, ולעולם לא חוזרים לדפדפן.
// SUPABASE_URL, SUPABASE_SECRET_KEY, ALLOWED_ORIGIN

import { createHash, randomBytes, randomInt } from "node:crypto";

const MAX_BODY_CHARS = 5000;
const MAX_PLAYERS = 50;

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
  const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: secretHeaders(prefer ? { Prefer: prefer } : {}),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok && r.status !== 409) {
    console.error("db", method, path, r.status, text);
    throw new ApiError("db_error", 500);
  }
  return { status: r.status, data };
}

// שליחת Broadcast לערוץ game:<code> דרך ה-REST של Supabase Realtime.
async function broadcast(code, event, payload) {
  const r = await fetch(`${process.env.SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: "POST",
    headers: secretHeaders(),
    body: JSON.stringify({ messages: [{ topic: `game:${code}`, event, payload, private: false }] }),
  });
  if (!r.ok) console.error("broadcast", r.status, await r.text());
  return r.ok;
}

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const cleanCode = (c) => String(c || "").replace(/\D/g, "").slice(0, 6);

function cleanNickname(n) {
  const s = String(n || "").replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim();
  if (s.length < 1) throw new ApiError("nickname_empty");
  if (s.length > 24) throw new ApiError("nickname_too_long");
  return s;
}

async function getGame(code) {
  const c = cleanCode(code);
  if (c.length !== 6) throw new ApiError("game_not_found", 404);
  const { data } = await db("GET", `games?code=eq.${c}&select=id,name,code,status&limit=1`);
  if (!data?.length) throw new ApiError("game_not_found", 404);
  return data[0];
}

async function listPlayers(gameId) {
  const { data } = await db("GET", `players?game_id=eq.${gameId}&select=id,nickname,joined_at&order=joined_at.asc,id.asc`);
  return data || [];
}

// ---------- פעולות ----------

const actions = {
  async ping() {
    return { ok: true, time: new Date().toISOString() };
  },

  // זמני עד Milestone 5 (אז ייכנס אימות מנחה): יוצר משחק בדיקה ב-Lobby.
  async host_create_test_game({ name }) {
    const gameName = String(name || "משחק בדיקה").slice(0, 60);
    for (let i = 0; i < 5; i++) {
      const code = String(randomInt(100000, 1000000));
      const { status, data } = await db("POST", "games", { name: gameName, code, status: "lobby" }, "return=representation");
      if (status !== 409) return { ok: true, code: data[0].code, name: data[0].name };
    }
    throw new ApiError("code_generation_failed", 500);
  },

  // זמני עד Milestone 5: סוגר את הכניסה.
  async host_start({ code }) {
    const game = await getGame(code);
    if (game.status !== "lobby") return { ok: true, status: game.status };
    const players = await listPlayers(game.id);
    await db("PATCH", `games?id=eq.${game.id}&status=eq.lobby`, {
      status: "live", started_at: new Date().toISOString(), player_count_at_start: players.length,
    });
    await broadcast(game.code, "game_started", { count: players.length });
    return { ok: true, status: "live" };
  },

  async public_state({ code }) {
    const game = await getGame(code);
    const players = await listPlayers(game.id);
    return {
      ok: true,
      game: { name: game.name, code: game.code, status: game.status },
      count: players.length,
      players: players.map((p) => p.nickname),
      max: MAX_PLAYERS,
    };
  },

  async join({ code, nickname }) {
    const nick = cleanNickname(nickname);
    const game = await getGame(code);
    if (game.status !== "lobby") throw new ApiError("game_started", 409);

    const before = await listPlayers(game.id);
    if (before.length >= MAX_PLAYERS) throw new ApiError("game_full", 409);

    const token = randomBytes(24).toString("base64url");
    const { status, data } = await db(
      "POST", "players",
      { game_id: game.id, nickname: nick, token_hash: sha256(token) },
      "return=representation"
    );
    if (status === 409) throw new ApiError("nickname_taken", 409);
    const me = data[0];

    // בדיקה אחרי הכתיבה: אם בו-זמנית נכנסו יותר מ-50, המאוחרים יוצאים.
    const after = await listPlayers(game.id);
    const place = after.findIndex((p) => p.id === me.id);
    if (place >= MAX_PLAYERS) {
      await db("DELETE", `players?id=eq.${me.id}`);
      throw new ApiError("game_full", 409);
    }

    await broadcast(game.code, "player_joined", { nickname: nick, count: after.length });
    return { ok: true, token, nickname: nick, game: { name: game.name, code: game.code, status: game.status }, count: after.length };
  },

  // חזרה אחרי רענון או ניתוק. ההשלמה המלאה ב-Milestone 6.
  async rejoin({ code, token }) {
    const game = await getGame(code);
    const hash = sha256(String(token || ""));
    const { data } = await db("GET", `players?game_id=eq.${game.id}&token_hash=eq.${hash}&select=nickname,total_score&limit=1`);
    if (!data?.length) throw new ApiError("player_not_found", 404);
    const players = await listPlayers(game.id);
    return {
      ok: true, nickname: data[0].nickname, score: data[0].total_score,
      game: { name: game.name, code: game.code, status: game.status }, count: players.length,
    };
  },
};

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

  try {
    return send(res, 200, await fn(body));
  } catch (e) {
    if (e instanceof ApiError) return send(res, e.status, { ok: false, error: e.code });
    console.error(body.action, e);
    return send(res, 500, { ok: false, error: "server_error" });
  }
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return {}; }
}
