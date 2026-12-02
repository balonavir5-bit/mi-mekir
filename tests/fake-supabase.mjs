// Supabase מדומה בזיכרון, לבדיקות בלבד.
// מחליף את fetch כך שהפונקציה api/game.js רצה כרגיל, בלי אינטרנט ובלי לגעת בנתונים אמיתיים.
// מכסה רק את מה שהמשחק משתמש בו: REST של טבלאות, בדיקת משתמש מנחה, ו-Broadcast.

import { randomUUID } from "node:crypto";

export const FAKE_URL = "https://fake.supabase.test";
export const HOST_ID = "11111111-1111-4111-8111-111111111111";
export const HOST_TOKEN = "host-test-token";

export function createFakeSupabase() {
  const tables = { questions: [], games: [], players: [] };
  const broadcasts = [];
  let clock = 0;
  const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++clock).toISOString();

  const defaults = {
    questions: () => ({ id: randomUUID(), options: ["כן", "לא"], correct_option: null, bet_ranges: null, bet_text: null, answer_seconds: 15, bet_seconds: 15, base_points: 1000, created_at: stamp(), updated_at: stamp() }),
    games: () => ({ id: randomUUID(), question_ids: [], status: "draft", current_index: 0, phase: "question_ready", phase_started_at: null, phase_ends_at: null, paused_remaining_ms: null, player_count_at_start: null, current_round: {}, settings: { low_response_threshold: 0.5, animations: true, demo: false }, created_at: stamp(), started_at: null, ended_at: null }),
    players: () => ({ id: randomUUID(), is_virtual: false, joined_at: stamp(), rounds: {}, total_score: 0, correct_count: 0, total_bet_ms: 0, rank: null, prev_rank: null }),
  };

  // ערך של עמודה, כולל נתיב JSON כמו rounds->q0->>answer
  function valueAt(row, key) {
    const parts = key.split(/(->>|->)/);
    let v = row[parts[0]];
    let asText = false;
    for (let i = 1; i < parts.length; i += 2) {
      asText = parts[i] === "->>";
      v = v && typeof v === "object" ? v[parts[i + 1]] : undefined;
    }
    if (v === undefined) return null;
    if (asText && v !== null && typeof v === "object") return JSON.stringify(v);
    return v;
  }

  function matches(row, key, expr) {
    const v = valueAt(row, key);
    if (expr === "is.null") return v === null;
    if (expr === "not.is.null") return v !== null;
    const dot = expr.indexOf(".");
    const op = expr.slice(0, dot), arg = expr.slice(dot + 1);
    if (op === "eq") return v !== null && String(v) === arg;
    if (op === "neq") return v === null || String(v) !== arg;
    if (op === "in") return arg.replace(/^\(|\)$/g, "").split(",").includes(String(v));
    if (op === "cs") { const want = JSON.parse(arg); return Array.isArray(v) && want.every((x) => v.includes(x)); }
    throw new Error(`fake-supabase: unsupported filter ${key}=${expr}`);
  }

  const RESERVED = new Set(["select", "order", "limit", "on_conflict"]);
  function filterRows(table, params) {
    let rows = tables[table].filter((r) => [...params].every(([k, e]) => RESERVED.has(k) || matches(r, k, e)));
    const order = params.get("order");
    if (order) {
      const keys = order.split(",").map((s) => s.split("."));
      rows = [...rows].sort((a, b) => {
        for (const [col, dir] of keys) {
          const x = a[col], y = b[col];
          if (x === y) continue;
          const c = x < y ? -1 : 1;
          return dir === "desc" ? -c : c;
        }
        return 0;
      });
    }
    const limit = params.get("limit");
    if (limit) rows = rows.slice(0, Number(limit));
    return rows;
  }

  function uniqueClash(table, row, ignoreId) {
    const others = tables[table].filter((r) => r.id !== ignoreId);
    if (table === "games") return others.some((g) => g.code === row.code);
    if (table === "players") return others.some((p) => p.game_id === row.game_id && p.nickname === row.nickname);
    return false;
  }

  const clone = (x) => structuredClone(x);
  const json = (status, data) => new Response(data === undefined ? "" : JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

  function rest(method, table, params, body, prefer) {
    if (!tables[table]) return json(404, { message: "no table" });
    const wantRows = /return=representation/.test(prefer || "");
    if (method === "GET") return json(200, clone(filterRows(table, params)));

    if (method === "POST") {
      const list = Array.isArray(body) ? body : [body];
      const upsert = params.get("on_conflict") === "id" && /merge-duplicates/.test(prefer || "");
      const out = [];
      for (const item of list) {
        const existing = upsert && item.id ? tables[table].find((r) => r.id === item.id) : null;
        if (existing) {
          const merged = { ...existing, ...clone(item) };
          if (uniqueClash(table, merged, existing.id)) return json(409, { code: "23505" });
          Object.assign(existing, merged);
          out.push(existing);
        } else {
          const row = { ...defaults[table](), ...clone(item) };
          if (uniqueClash(table, row)) return json(409, { code: "23505", message: "duplicate key" });
          tables[table].push(row);
          out.push(row);
        }
      }
      return json(201, wantRows ? clone(out) : undefined);
    }

    if (method === "PATCH") {
      const rows = filterRows(table, params);
      for (const r of rows) {
        const merged = { ...r, ...clone(body) };
        if (uniqueClash(table, merged, r.id)) return json(409, { code: "23505" });
        Object.assign(r, merged);
      }
      return json(200, wantRows ? clone(rows) : undefined);
    }

    if (method === "DELETE") {
      const rows = filterRows(table, params);
      const ids = new Set(rows.map((r) => r.id));
      tables[table] = tables[table].filter((r) => !ids.has(r.id));
      if (table === "games") tables.players = tables.players.filter((p) => !ids.has(p.game_id)); // on delete cascade
      return json(200, wantRows ? clone(rows) : undefined);
    }
    return json(405, { message: "method" });
  }

  async function fakeFetch(input, init = {}) {
    const url = new URL(String(input));
    if (url.origin !== FAKE_URL) throw new Error(`fake-supabase: blocked request to ${url.origin}`);
    const method = (init.method || "GET").toUpperCase();
    const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const body = init.body ? JSON.parse(init.body) : undefined;

    if (url.pathname === "/auth/v1/user") {
      return headers.authorization === `Bearer ${HOST_TOKEN}` ? json(200, { id: HOST_ID }) : json(401, { message: "invalid token" });
    }
    if (url.pathname === "/realtime/v1/api/broadcast") {
      for (const m of body.messages) broadcasts.push({ topic: m.topic, event: m.event, payload: m.payload });
      return json(202, {});
    }
    const m = url.pathname.match(/^\/rest\/v1\/(\w+)$/);
    if (m) return rest(method, m[1], url.searchParams, body, headers.prefer);
    return json(404, { message: "not found" });
  }

  return { tables, broadcasts, fetch: fakeFetch };
}
