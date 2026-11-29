// הפונקציה היחידה של המשחק. ראו spec/ARCHITECTURE.md, סעיף "לוגיקה".
// המפתחות נקראים ממשתני הסביבה של Vercel בלבד, ולעולם לא חוזרים לדפדפן.
// SUPABASE_URL, SUPABASE_SECRET_KEY, ALLOWED_ORIGIN

const MAX_BODY_CHARS = 5000;

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", process.env.ALLOWED_ORIGIN || "");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Vary", "Origin");
}

function send(res, status, body) {
  res.status(status).json(body);
}

// שליחת Broadcast לערוץ game:<code> דרך ה-REST של Supabase Realtime.
async function broadcast(code, event, payload) {
  const r = await fetch(`${process.env.SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: process.env.SUPABASE_SECRET_KEY,
      Authorization: `Bearer ${process.env.SUPABASE_SECRET_KEY}`,
    },
    body: JSON.stringify({ messages: [{ topic: `game:${code}`, event, payload, private: false }] }),
  });
  return r.ok;
}

const actions = {
  // Milestone 1: בדיקת חיים.
  async ping() {
    return { ok: true, time: new Date().toISOString() };
  },
  // Milestone 1: הודעת בדיקה קבועה לערוץ TEST. יוסר ב-Milestone 5, כשתהיה כניסת מנחה.
  async test_broadcast() {
    const sent = await broadcast("TEST", "test", { text: "שלום מהמנחה! הצנרת עובדת ✓", at: Date.now() });
    return sent ? { ok: true } : { ok: false, error: "broadcast_failed" };
  },
};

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

  const fn = actions[body.action];
  if (!fn) return send(res, 400, { ok: false, error: "unknown_action" });

  try {
    return send(res, 200, await fn(body));
  } catch (e) {
    console.error(body.action, e);
    return send(res, 500, { ok: false, error: "server_error" });
  }
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return {}; }
}
