// רכיבי משחק משותפים: שעון שרת, טבעת טיימר, טווחים וצורות הימור.
import { avatarMini } from "./ui.js?v=m12";

let offset = 0; // הפרש בין שעון השרת לשעון המכשיר
export function syncClock(serverNowIso) {
  if (serverNowIso) offset = Date.parse(serverNowIso) - Date.now();
}
export const serverNow = () => Date.now() + offset;
export const remainingMs = (endsIso) => (endsIso ? Math.max(0, Date.parse(endsIso) - serverNow()) : 0);

export const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// יצירת אלמנט קצרה. טקסט תמיד נכנס כ-textContent.
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}

const SHAPES = [
  '<path d="M12 3 22 20H2z"/>',
  '<circle cx="12" cy="12" r="9.5"/>',
  '<rect x="3" y="3" width="18" height="18" rx="3"/>',
  '<path d="M12 1.5 22.5 12 12 22.5 1.5 12z"/>',
];
export function shape(i) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  s.setAttribute("fill", "currentColor");
  s.innerHTML = SHAPES[i];
  return s;
}

export const rangeLabel = (r) => (r.max === null ? `${r.min}+` : r.min === r.max ? `${r.min}` : `${r.min}–${r.max}`);

// מילת היחידה ליד הטווח: "1 שחקן", "2–3 שחקנים".
export const rangeUnit = (r) => (r.min === 1 && r.max === 1 ? "שחקן" : "שחקנים");

// טווח עם מילת יחידה: המספרים משמאל לימין, והמילה בעברית לידם.
export function rangeWithUnit(r) {
  return h("span", { class: "rwu" }, h("span", { class: "ltr" }, rangeLabel(r)), " ", h("span", { class: "unit" }, rangeUnit(r)));
}

// כותרת ההימור: הניסוח מהמאגר אם יש, אחרת כותרת כללית.
export function betPrompt(q) {
  if (q?.bet_text) return q.bet_text;
  return q?.type === "knowledge" ? "כמה כאן ענו נכון?" : 'כמה כאן ענו "כן"?';
}

// שורת ההסבר מתחת לכותרת: מה בדיוק מהמרים, ומתוך כמה שחקנים.
export function betHint(q, n) {
  const what = q?.type === "knowledge" ? "ענו נכון" : 'ענו "כן"';
  return h("p", { class: "bet-hint" }, `בחרו כמה שחקנים לדעתכם ${what}`,
    n ? h("span", { class: "of" }, " · מתוך ", h("b", { class: "ltr" }, String(n)), " שחקנים") : "");
}

// ראש מסך ההימור. בלי ניסוח להימור: קופסה עם השאלה המקורית, ומתחתיה כותרת כללית.
// עם ניסוח להימור: הניסוח בקופסה הבהירה, והשאלה המקורית בכותרת הגדולה (עם "השאלה הייתה:" מעליה).
export function betHead(q, { h1Style = "", suffix = "" } = {}) {
  if (!q?.bet_text) return [questionBox(q), h("h1", { style: h1Style }, betPrompt(q), suffix)];
  return [
    h("div", { class: "qbox" }, h("span", { class: "qbox-t" }, q.bet_text, suffix)),
    h("div", { style: "display:grid;gap:2px;justify-items:center;text-align:center" },
      h("span", { class: "qbox-l", style: "opacity:.8" }, "השאלה הייתה:"), h("h1", { style: h1Style }, q.text)),
  ];
}

// תזכורת לשאלה המקורית, כדי שיהיה ברור על מה מהמרים.
export function questionBox(q) {
  if (!q?.text) return "";
  return h("div", { class: "qbox" }, h("span", { class: "qbox-l" }, "השאלה הייתה:"), h("span", { class: "qbox-t" }, q.text));
}

// טבעת טיימר שמתרוקנת. בחמש השניות האחרונות הופכת לכתום ופועמת.
export function timerRing(endsIso, totalSec, onEnd) {
  const num = h("b", { class: "ltr" }, "");
  const ring = h("div", { class: "tring", role: "timer", "aria-live": "off" }, num);
  let done = false;
  const tick = () => {
    if (!ring.isConnected && done) return;
    const ms = remainingMs(endsIso);
    const sec = Math.ceil(ms / 1000);
    num.textContent = String(sec).padStart(2, "0");
    ring.style.setProperty("--p", Math.max(0, Math.min(100, (ms / (totalSec * 1000)) * 100)));
    ring.classList.toggle("hot", sec > 0 && sec <= 5);
    if (ms <= 0 && !done) { done = true; onEnd?.(); }
  };
  tick();
  const id = setInterval(() => { tick(); if (done && !ring.isConnected) clearInterval(id); }, 200);
  ring.stop = () => clearInterval(id);
  return ring;
}

// מספר שמתגלגל מ-0 עד היעד ונעצר בקפיצה.
export function countUp(el, target, ms = 1200) {
  if (reduceMotion()) { el.textContent = target; return Promise.resolve(); }
  return new Promise((resolve) => {
    const start = performance.now();
    const step = (t) => {
      const k = Math.max(0, Math.min(1, (t - start) / ms));
      el.textContent = Math.round(target * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(step);
      else { el.classList.add("landed"); resolve(); }
    };
    requestAnimationFrame(step);
  });
}

export const wait = (ms) => new Promise((r) => setTimeout(r, reduceMotion() ? 0 : ms));

// ---------- Milestone 4: ניקוד ודירוג ----------

export const fmt = (n) => Number(n || 0).toLocaleString("en-US");

// קונפטי: חתיכות צבעוניות שנופלות. רק למי שצדק, ולא כשמבוקש פחות תנועה.
export function confetti(count = 70) {
  if (reduceMotion()) return;
  const colors = ["var(--mag)", "var(--sun)", "var(--teal)", "var(--orange)", "var(--cream)"];
  const box = h("div", { class: "confetti", "aria-hidden": "true" });
  for (let i = 0; i < count; i++) {
    const w = 6 + Math.random() * 8;
    box.append(h("i", {
      style: `left:${Math.random() * 100}%;width:${w}px;height:${w * (Math.random() < 0.5 ? 1 : 2.2)}px;background:${colors[i % 5]};` +
        `--x:${(Math.random() - 0.5) * 160}px;--r:${(Math.random() - 0.5) * 1440}deg;animation-duration:${1.8 + Math.random() * 1.6}s;animation-delay:${Math.random() * 0.5}s;` +
        (Math.random() < 0.3 ? "border-radius:50%" : ""),
    }));
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 4200);
}

// נקודות שצפות מעל אלמנט: "+1,400".
export function floatPoints(anchor, text) {
  if (reduceMotion() || !anchor) return;
  const f = h("span", { class: "floatpts ltr", "aria-hidden": "true" }, text);
  anchor.append(f);
  setTimeout(() => f.remove(), 1700);
}

// תג שינוי מיקום: ↑2 בטורקיז, ↓1 במג'נטה. בלי שינוי או בסבב הראשון: כלום.
export function moveBadge(rank, prevRank) {
  if (!prevRank || !rank) return "";
  if (prevRank === rank) return h("span", { class: "mv same", "aria-label": "באותו מקום" }, "=");
  const up = prevRank > rank;
  return h("span", { class: "mv " + (up ? "up" : "down"), "aria-label": up ? `עלה ${prevRank - rank} מקומות` : `ירד ${rank - prevRank} מקומות` },
    up ? "↑" : "↓", h("span", { class: "ltr" }, String(Math.abs(prevRank - rank))));
}

// ארבעת המובילים. כל שורה מתחילה במקום הקודם שלה וגולשת למקום החדש.
export function leaderboard(top, { big = false } = {}) {
  const list = h("ol", { class: "lb" + (big ? " big" : "") });
  const prevOrder = [...top].filter((p) => p.prev_rank).sort((a, b) => a.prev_rank - b.prev_rank).map((p) => p.nickname);
  top.forEach((p, i) => {
    const was = prevOrder.indexOf(p.nickname);
    const from = p.prev_rank && was !== -1 ? `${(was - i) * 115}%` : p.prev_rank ? "160%" : "40%";
    const row = h("li", { class: "lb-row", style: `--from:${from};--o:${p.prev_rank && was !== -1 ? 1 : 0};--d:${0.25 + i * 0.08}s` },
      h("span", { class: `lb-rank c${i % 4} ltr` }, String(p.rank)),
      avatarMini(p.nickname, p.av),
      h("span", { class: "lb-name" }, p.nickname),
      moveBadge(p.rank, p.prev_rank),
      h("b", { class: "lb-score ltr" }, fmt(p.score)));
    list.append(row);
  });
  return list;
}

// טבעת טיימר לפי מצב המשחק: רגילה, או קפואה בזמן השהיה.
export function stateRing(s, onEnd) {
  if (!s.paused) return timerRing(s.phase_ends_at, s.duration || 15, onEnd);
  const total = (s.duration || 15) * 1000;
  const num = h("b", { class: "ltr" }, String(Math.ceil((s.remaining_ms || 0) / 1000)).padStart(2, "0"));
  const ring = h("div", { class: "tring paused", role: "timer", "aria-label": "הטיימר מושהה" }, num, h("span", { class: "pz" }, "⏸"));
  ring.style.setProperty("--p", Math.max(0, Math.min(100, ((s.remaining_ms || 0) / total) * 100)));
  ring.stop = () => {};
  return ring;
}
