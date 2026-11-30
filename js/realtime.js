import { CONFIG } from "./config.js?v=m5c";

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
    .subscribe((status) => onStatus(status));
  return () => c.removeChannel(channel);
}
