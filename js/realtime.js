import { CONFIG } from "./config.js?v=m5d";

// חיבור ל-Supabase Realtime עם המפתח הציבורי. האזנה בלבד.
// הלקוח נוצר רק כשצריך, כך שתקלה בטעינת הספרייה לא מפילה את שאר הדף.
let client = null;

export function getClient() {
  if (!client && window.supabase?.createClient) {
    client = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_PUBLISHABLE_KEY);
  }
  return client;
}

export function listenToGame(code, onMessage, onStatus = () => {}) {
  const c = getClient();
  if (!c) { onStatus("UNAVAILABLE"); return () => {}; }
  const channel = c.channel(`game:${code}`);
  channel
    .on("broadcast", { event: "*" }, (msg) => onMessage(msg.event, msg.payload))
    .subscribe((status) => { rtOk = status === "SUBSCRIBED"; onStatus(status); });
  return () => c.removeChannel(channel);
}

// מצב החיבור החי. כשהוא תקין בודקים לאט (גיבוי בלבד). כשהוא נופל, בודקים מהר כדי שלא יהיו עיכובים.
let rtOk = false;
export const isRealtimeOk = () => rtOk;

export function startPolling(fn, fastMs = 1500, slowMs = 6000) {
  let last = 0, busy = false;
  return setInterval(async () => {
    if (busy || document.hidden) return;
    if (Date.now() - last < (rtOk ? slowMs : fastMs)) return;
    last = Date.now(); busy = true;
    try { await fn(); } finally { busy = false; }
  }, 300);
}
