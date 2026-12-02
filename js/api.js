import { CONFIG } from "./config.js?v=m15";

// קריאה אחת לפונקציה בשרת. תמיד מחזירה אובייקט JSON.
export async function callApi(action, data = {}) {
  try {
    const res = await fetch(CONFIG.API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...data }),
    });
    return await res.json();
  } catch {
    return { ok: false, error: "network" };
  }
}
