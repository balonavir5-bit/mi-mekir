import { CONFIG } from "./config.js?v=m15";
import { getClient } from "./realtime.js?v=m15";

// כניסת מנחה דרך Supabase Auth. הסיסמה נשלחת רק ל-Supabase ולא נשמרת בקוד.
export async function signIn(email, password) {
  const c = getClient();
  if (!c) return { ok: false, error: "network" };
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) return { ok: false, error: error.status === 400 ? "invalid_login" : "network" };
  return { ok: true };
}

export async function signOut() {
  await getClient()?.auth.signOut();
}

export async function accessToken() {
  const { data } = (await getClient()?.auth.getSession()) || {};
  return data?.session?.access_token || null;
}

// קריאה לפעולת מנחה: כמו callApi, עם הטוקן של המנחה בכותרת.
export async function hostApi(action, data = {}) {
  const token = await accessToken();
  if (!token) return { ok: false, error: "auth_required" };
  try {
    const res = await fetch(CONFIG.API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action, ...data }),
    });
    return await res.json();
  } catch {
    return { ok: false, error: "network" };
  }
}
