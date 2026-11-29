import { callApi } from "./api.js";
import { listenToGame } from "./realtime.js";

// Milestone 1: בדיקת צנרת בלבד. משחק הבדיקה הקבוע הוא TEST.
export const TEST_CODE = "TEST";

export function setStatus(el, ok, text) {
  el.classList.toggle("ok", ok === true);
  el.classList.toggle("bad", ok === false);
  el.lastChild.textContent = text;
}

export async function checkApi(statusEl) {
  const r = await callApi("ping");
  setStatus(statusEl, !!r.ok, r.ok ? "השרת עונה" : "אין חיבור לשרת");
}

export function showBroadcasts(statusEl, outEl) {
  listenToGame(
    TEST_CODE,
    (event, payload) => {
      outEl.innerHTML = "";
      const p = document.createElement("p");
      p.className = "msg";
      p.textContent = payload?.text ?? event;
      outEl.appendChild(p);
    },
    (s) => setStatus(statusEl, s === "SUBSCRIBED", s === "SUBSCRIBED" ? "מחובר לזמן אמת" : "מתחבר…")
  );
}
