// אפקטים קוליים למסך הקהל. כל הצלילים מסונתזים בדפדפן (Web Audio), בלי קובצי שמע.
// דפדפנים לא מנגנים צליל לפני שמישהו לחץ על הדף, לכן unlock() נקרא מהלחיצה הראשונה.

let ctx = null;
let master = null;
let muted = false;
try { muted = localStorage.getItem("mmk:mute") === "1"; } catch {}

export function unlock() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  if (!ctx) {
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor(); // מונע קפיצות עוצמה כשכמה צלילים מתנגנים יחד
    master.connect(comp).connect(ctx.destination);
  }
  if (ctx.state === "suspended") ctx.resume();
  return true;
}

export const isReady = () => !!ctx && ctx.state === "running";
export const isMuted = () => muted;
export function setMuted(m) {
  muted = !!m;
  try { localStorage.setItem("mmk:mute", muted ? "1" : ""); } catch {}
}

// צליל בסיסי: תדר, זמן התחלה (שניות מעכשיו), אורך, וצורת גל.
function tone(freq, at, dur, { type = "sine", vol = 0.25, to = null, attack = 0.008 } = {}) {
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
}

// רעש מסונן: לתופים, משב רוח ומחיאות כפיים.
let noiseBuf = null;
function noise(at, dur, { vol = 0.2, freq = 1200, q = 0.8, type = "bandpass", to = null } = {}) {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(freq, t);
  if (to) f.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.05);
}

const N = (semi) => 440 * Math.pow(2, (semi - 9) / 12 + 0); // 0 = דו (C4)
const C5 = 12;

const SOUNDS = {
  // שחקן הצטרף: "פופ" קטן ועולה
  join() { tone(N(C5 + 7), 0, 0.14, { type: "triangle", vol: 0.55, to: N(C5 + 14) }); tone(N(C5 + 19), 0.06, 0.12, { vol: 0.2 }); },
  // המשחק מתחיל: ג'ינגל קצר
  start() { [0, 4, 7, 12].forEach((s, i) => tone(N(C5 + s), i * 0.09, 0.25, { type: "square", vol: 0.07 })); tone(N(C5 + 12), 0.36, 0.5, { type: "triangle", vol: 0.2 }); },
  // מעבר לשאלה הבאה: משב רוח
  whoosh() { noise(0, 0.6, { vol: 0.9, freq: 400, to: 3000, q: 0.5 }); },
  // שאלה מופיעה: משב קצר וצלצול
  question() { noise(0, 0.3, { vol: 0.5, freq: 600, to: 2500, q: 0.5 }); tone(N(C5 + 4), 0.18, 0.5, { vol: 0.2 }); tone(N(C5 + 11), 0.28, 0.6, { vol: 0.14 }); },
  // ספירה לאחור, 5 השניות האחרונות. בשנייה האחרונה הצליל גבוה יותר.
  tick(last) { tone(last ? 1320 : 880, 0, 0.09, { type: "square", vol: last ? 0.3 : 0.22 }); },
  // נעילה: "קלאנק"
  lock() { tone(180, 0, 0.18, { type: "square", vol: 0.12, to: 90 }); noise(0, 0.08, { vol: 0.2, freq: 2500, q: 2 }); tone(N(C5 - 5), 0.12, 0.25, { type: "triangle", vol: 0.15 }); },
  // פתיחת ההימור: מטבעות עולים
  bet() { [0, 5, 9, 12, 16].forEach((s, i) => tone(N(C5 + 12 + s), i * 0.06, 0.18, { type: "triangle", vol: 0.13 })); },
  // גרף ההימורים: העמודות עולות
  bars() { tone(220, 0, 1.1, { type: "sawtooth", vol: 0.12, to: 660 }); noise(0, 1.1, { vol: 0.4, freq: 500, to: 2500, q: 0.6 }); },
  // תיפוף לפני החשיפה
  drumroll(dur = 0.8) {
    let t = 0, gap = 0.07;
    while (t < dur) { noise(t, 0.06, { vol: 0.5 + 0.5 * (t / dur), freq: 700, q: 0.7, type: "lowpass" }); t += gap; gap = Math.max(0.035, gap * 0.95); }
  },
  // הטווח הנכון נחשף: "טה-דה"
  reveal() {
    noise(0, 0.25, { vol: 0.25, freq: 6000, type: "highpass" }); // מצלת
    [[0, 0], [4, 0], [7, 0], [12, 0.12]].forEach(([s, at]) => tone(N(C5 + s), at, 0.9, { type: "triangle", vol: 0.12 }));
    tone(N(C5 - 12), 0, 0.9, { type: "sine", vol: 0.2 });
  },
  // המספר מתגלגל
  pop() { tone(N(C5 + 12), 0, 0.12, { type: "triangle", vol: 0.45, to: N(C5 + 19) }); },
  // יש מי שצדק: נצנוצים ומחיאות כפיים
  cheer() {
    for (let i = 0; i < 8; i++) tone(N(C5 + 12 + [0, 4, 7, 12, 16, 19, 24, 28][i]), i * 0.05, 0.3, { vol: 0.07 });
    for (let i = 0; i < 26; i++) noise(0.15 + Math.random() * 1.1, 0.04, { vol: 0.08 + Math.random() * 0.08, freq: 1500 + Math.random() * 1500, q: 1.5 });
  },
  // אף אחד לא צדק: "אוווו" יורד ועדין
  aww() { tone(N(C5 + 2), 0, 0.35, { type: "triangle", vol: 0.15 }); tone(N(C5 + 1), 0.3, 0.35, { type: "triangle", vol: 0.15 }); tone(N(C5), 0.6, 0.7, { type: "triangle", vol: 0.15, to: N(C5 - 3) }); },
  // טבלת המובילים: פאנפרה קצרה
  leaders() {
    [[7, 0, 0.14], [7, 0.15, 0.14], [7, 0.3, 0.14], [12, 0.45, 0.6]].forEach(([s, at, d]) => {
      tone(N(C5 + s), at, d, { type: "sawtooth", vol: 0.06 }); tone(N(C5 + s - 12), at, d, { type: "square", vol: 0.04 });
    });
  },
  // פודיום: פאנפרה גדולה
  fanfare() {
    const seq = [[0, 0, 0.18], [4, 0.2, 0.18], [7, 0.4, 0.18], [12, 0.6, 0.45], [7, 1.08, 0.16], [12, 1.26, 1.1]];
    seq.forEach(([s, at, d]) => {
      tone(N(C5 + s), at, d, { type: "sawtooth", vol: 0.07 });
      tone(N(C5 + s + 4), at, d, { type: "triangle", vol: 0.05 });
      tone(N(C5 + s - 12), at, d, { type: "square", vol: 0.04 });
    });
    noise(1.26, 0.9, { vol: 0.18, freq: 7000, type: "highpass" });
    for (let i = 0; i < 40; i++) noise(1.3 + Math.random() * 1.8, 0.04, { vol: 0.08 + Math.random() * 0.08, freq: 1500 + Math.random() * 1500, q: 1.5 });
  },
};

// מנגן צליל לפי שם. בשקט אם אין הרשאה, אם מושתק, או אם החלון מוסתר.
export function play(name, ...args) {
  if (muted || !isReady() || document.hidden) return;
  try { SOUNDS[name]?.(...args); } catch {}
}
