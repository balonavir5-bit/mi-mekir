import { CONFIG } from "./config.js";

// חיבור ל-Supabase Realtime עם המפתח הציבורי. האזנה בלבד.
const client = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_PUBLISHABLE_KEY);

export function listenToGame(code, onMessage, onStatus = () => {}) {
  const channel = client.channel(`game:${code}`);
  channel
    .on("broadcast", { event: "*" }, (msg) => onMessage(msg.event, msg.payload))
    .subscribe((status) => onStatus(status));
  return () => client.removeChannel(channel);
}
