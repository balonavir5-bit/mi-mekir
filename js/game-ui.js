// רכיבי משחק משותפים: שעון שרת, טבעת טיימר, טווחים וצורות הימור.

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

export function betPrompt(q) {
  return q?.type === "knowledge" ? "כמה כאן ענו נכון?" : 'כמה כאן ענו "כן"?';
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
      const k = Math.min(1, (t - start) / ms);
      el.textContent = Math.round(target * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(step);
      else { el.classList.add("landed"); resolve(); }
    };
    requestAnimationFrame(step);
  });
}

export const wait = (ms) => new Promise((r) => setTimeout(r, reduceMotion() ? 0 : ms));
