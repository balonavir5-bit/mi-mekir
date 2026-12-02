// אפקטים קוליים למסך הקהל. כל הצלילים מקוריים ומסונתזים בדפדפן (Web Audio), בלי קובצי שמע.
// "כלים" קטנים (פעמון, מרימבה, כלי נשיפה, תופים, מחיאות כפיים) עם הדהוד של אולם,
// ומהם בנוי צליל לכל שלב במשחק.
// דפדפנים לא מנגנים צליל לפני שמישהו לחץ על הדף, לכן unlock() נקרא מהלחיצה הראשונה.

let ctx = null;
let out = null;   // כל הצלילים נכנסים לכאן
let verb = null;  // שליחה להדהוד
let muted = false; // נקבע מהקונסולה של המנחה

export function unlock() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  if (!ctx) build(new AC());
  if (ctx.state === "suspended") ctx.resume();
  return true;
}

// בונה את שרשרת השמע: יציאה ראשית, דוחס עוצמה, והדהוד של אולם.
function build(c) {
  ctx = c;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.ratio.value = 4;
  const master = ctx.createGain();
  master.gain.value = 0.7;
  master.connect(comp).connect(ctx.destination);
  out = ctx.createGain();
  out.connect(master);
  // הדהוד: תגובת אולם מלאכותית (רעש שדועך) בתוך Convolver
  const len = Math.floor(ctx.sampleRate * 2.2);
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
  }
  const conv = ctx.createConvolver();
  conv.buffer = ir;
  const wet = ctx.createGain();
  wet.gain.value = 0.32;
  verb = ctx.createGain();
  verb.connect(conv).connect(wet).connect(master);
}

export const isReady = () => !!ctx && ctx.state === "running";
export const isMuted = () => muted;
export function setMuted(m) { muted = !!m; }

// ---------- כלים בסיסיים ----------

const T = (at) => ctx.currentTime + at;
const hz = (n) => 440 * Math.pow(2, (n - 69) / 12); // מספר תו MIDI לתדר. 60 = דו אמצעי

// מעטפת עוצמה: עלייה מהירה ודעיכה, עם שליחה להדהוד
function env(at, dur, vol, attack = 0.005, send = 0.3) {
  const g = ctx.createGain();
  const t = T(at);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  g.connect(out);
  if (send) { const s = ctx.createGain(); s.gain.value = send; g.connect(s).connect(verb); }
  return g;
}

function osc(type, f, at, dur, dest, detune = 0) {
  const o = ctx.createOscillator();
  o.type = type; o.frequency.setValueAtTime(f, T(at)); o.detune.value = detune;
  o.connect(dest); o.start(T(at)); o.stop(T(at + dur + 0.1));
  return o;
}

// פעמון: צלילים עיליים לא הרמוניים שדועכים, כמו פעמון זכוכית
function bell(n, at, vol = 0.18, dur = 1.6) {
  [[1, 1], [2.76, 0.4], [5.4, 0.18], [8.93, 0.08]].forEach(([m, v], i) => {
    osc("sine", hz(n) * m, at, dur, env(at, dur / (1 + i * 0.8), vol * v, 0.002, 0.5));
  });
}

// מרימבה: צליל עץ חם וקצר
function marimba(n, at, vol = 0.3) {
  osc("sine", hz(n), at, 0.5, env(at, 0.45, vol, 0.002, 0.25));
  osc("sine", hz(n) * 4, at, 0.1, env(at, 0.08, vol * 0.25, 0.001, 0.1));
}

// כלי נשיפה ממתכת: שלושה מתנדים מעט לא מכוונים, דרך מסנן שנפתח בהתחלה
function brass(n, at, dur, vol = 0.12) {
  const f = ctx.createBiquadFilter();
  f.type = "lowpass"; f.Q.value = 1.5;
  f.frequency.setValueAtTime(500, T(at));
  f.frequency.exponentialRampToValueAtTime(3200, T(at + 0.06));
  f.frequency.exponentialRampToValueAtTime(1600, T(at + Math.max(0.1, Math.min(dur, 0.4))));
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, T(at));
  g.gain.exponentialRampToValueAtTime(vol, T(at + 0.04));
  g.gain.setValueAtTime(vol * 0.8, T(at + Math.max(0.05, dur - 0.08)));
  g.gain.exponentialRampToValueAtTime(0.0001, T(at + dur + 0.15));
  f.connect(g).connect(out);
  const s = ctx.createGain(); s.gain.value = 0.35; g.connect(s).connect(verb);
  [-8, 0, 8].forEach((d) => osc("sawtooth", hz(n), at, dur + 0.2, f, d));
}

// משטח צליל רך לרקע
function pad(notes, at, dur, vol = 0.05) {
  notes.forEach((n) => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, T(at));
    g.gain.exponentialRampToValueAtTime(vol, T(at + dur * 0.5));
    g.gain.exponentialRampToValueAtTime(0.0001, T(at + dur));
    g.connect(out);
    const s = ctx.createGain(); s.gain.value = 0.6; g.connect(s).connect(verb);
    [-10, 10].forEach((d) => osc("triangle", hz(n), at, dur, g, d));
  });
}

let noiseBuf = null;
function noise(at, dur, dest, { type = "bandpass", f = 1500, q = 0.8, to = null } = {}) {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf; src.loop = true;
  const fl = ctx.createBiquadFilter();
  fl.type = type; fl.Q.value = q;
  fl.frequency.setValueAtTime(f, T(at));
  if (to) fl.frequency.exponentialRampToValueAtTime(to, T(at + dur));
  src.connect(fl).connect(dest);
  src.start(T(at), Math.random()); src.stop(T(at + dur + 0.1));
}

// תופים
function snare(at, vol = 0.35) {
  noise(at, 0.18, env(at, 0.16, vol, 0.001, 0.25), { type: "highpass", f: 1800, q: 0.5 });
  osc("triangle", 190, at, 0.1, env(at, 0.08, vol * 0.6, 0.001, 0.1));
}
function kick(at, vol = 0.6) {
  const o = osc("sine", 140, at, 0.4, env(at, 0.38, vol, 0.002, 0.05));
  o.frequency.exponentialRampToValueAtTime(42, T(at + 0.3));
}
function timpani(n, at, vol = 0.5, dur = 1.4) {
  const o = osc("sine", hz(n) * 1.03, at, dur, env(at, dur, vol, 0.004, 0.4));
  o.frequency.exponentialRampToValueAtTime(hz(n), T(at + 0.15));
  noise(at, 0.08, env(at, 0.07, vol * 0.3, 0.001, 0.2), { type: "lowpass", f: 400 });
}
function crash(at, vol = 0.22, dur = 2) {
  noise(at, dur, env(at, dur, vol, 0.002, 0.5), { type: "highpass", f: 5000, q: 0.3 });
  noise(at, dur * 0.6, env(at, dur * 0.6, vol * 0.5, 0.002, 0.4), { type: "bandpass", f: 9000, q: 0.6 });
}
function woodblock(f, at, vol = 0.35) {
  osc("sine", f, at, 0.08, env(at, 0.07, vol, 0.001, 0.15));
  noise(at, 0.02, env(at, 0.02, vol * 0.4, 0.001, 0), { f: f * 2, q: 4 });
}

// מחיאות כפיים של קהל: הרבה מחיאות קצרות שמתרבות ודועכות
function applause(at, dur, vol = 0.22) {
  const n = Math.floor(dur * 45);
  for (let i = 0; i < n; i++) {
    const k = i / n;
    const t = at + k * dur + Math.random() * 0.05;
    const v = vol * (k < 0.15 ? k / 0.15 : 1 - (k - 0.15) * 0.85) * (0.5 + Math.random() * 0.5);
    noise(t, 0.03, env(t, 0.03, v, 0.001, 0.35), { f: 900 + Math.random() * 1800, q: 1.2 });
  }
}

// משב רוח עולה
function riser(at, dur, from, to, vol = 0.25) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, T(at));
  g.gain.exponentialRampToValueAtTime(vol, T(at + dur * 0.85));
  g.gain.exponentialRampToValueAtTime(0.0001, T(at + dur));
  g.connect(out);
  const s = ctx.createGain(); s.gain.value = 0.5; g.connect(s).connect(verb);
  noise(at, dur, g, { f: from, to, q: 0.9 });
}

// ---------- הצלילים של המשחק ----------

const PENTA = [72, 74, 76, 79, 81, 84];
let joinStep = 0;

const SOUNDS = {
  // שחקן הצטרף: שני תווי מרימבה. כל הצטרפות מנגנת תווים אחרים, כך שיחד נוצרת מנגינה.
  join() {
    const i = joinStep++ % PENTA.length;
    marimba(PENTA[i], 0, 0.32); marimba(PENTA[(i + 2) % PENTA.length], 0.09, 0.26);
  },
  // המשחק מתחיל: תרועה קצרה עם תופים ומצלה
  start() {
    snare(0, 0.25); snare(0.12, 0.3); kick(0.24);
    brass(67, 0, 0.12); brass(72, 0.12, 0.12);
    [60, 64, 76].forEach((n) => brass(n, 0.24, 0.6, n === 76 ? 0.13 : 0.08));
    crash(0.24, 0.2, 1.8);
  },
  // מעבר לשאלה הבאה: משב שעולה ונוחת על "בום" עמוק
  whoosh() { riser(0, 0.6, 300, 4000, 0.3); kick(0.58, 0.45); bell(84, 0.6, 0.06, 1.2); },
  // שאלה מופיעה: פעמונים עולים, "דינג-דינג-דינג" של תשומת לב
  question() {
    pad([60, 64, 67, 71], 0, 1.6, 0.035);
    bell(76, 0, 0.16); bell(79, 0.12, 0.14); bell(84, 0.24, 0.16, 2);
  },
  // 5 השניות האחרונות: טיק של עץ, ובשנייה האחרונה טיק גבוה עם פעמון
  tick(last) { woodblock(last ? 1500 : 1100, 0, last ? 0.9 : 0.75); if (last) bell(91, 0.02, 0.05, 0.5); },
  // נעילה: מכת תוף עמוקה ו"קליק" של מנעול
  lock() { timpani(43, 0, 0.5, 0.9); woodblock(2200, 0.02, 0.25); bell(79, 0.05, 0.07, 0.6); bell(74, 0.12, 0.06, 0.9); },
  // פתיחת ההימור: מטבעות מנצנצים
  bet() {
    [0, 4, 7, 12, 16, 19].forEach((s, i) => bell(79 + s, i * 0.055, 0.1, 0.7));
    marimba(67, 0, 0.25); marimba(74, 0.11, 0.2); kick(0, 0.3);
  },
  // גרף ההימורים: העמודות עולות עם משטח, משב ותווים עולים
  bars() {
    riser(0, 1.1, 200, 3000, 0.18);
    pad([57, 60, 64], 0, 1.3, 0.04);
    [0, 0.25, 0.5, 0.75].forEach((t, i) => marimba(60 + i * 4, t, 0.18));
  },
  // תיפוף לפני החשיפה: תוף סנר שמאיץ ומתחזק, עם טימפני מתחת
  drumroll(dur = 0.8) {
    let t = 0, gap = 0.06;
    while (t < dur) { snare(t, 0.08 + 0.22 * (t / dur)); t += gap; gap = Math.max(0.03, gap * 0.94); }
    timpani(36, 0, 0.25, dur + 0.2);
  },
  // הטווח הנכון נחשף: מצלה, אקורד כלי נשיפה מלא ופעמונים
  reveal() {
    crash(0, 0.24, 2.2); kick(0, 0.6); timpani(36, 0, 0.45);
    [60, 64, 67, 72].forEach((n) => brass(n, 0, 0.75, 0.085));
    brass(76, 0.02, 0.75, 0.07);
    bell(84, 0.05, 0.12, 2); bell(88, 0.12, 0.09, 2);
  },
  // המספר נוחת
  pop() { marimba(84, 0, 0.55); bell(96, 0.01, 0.08, 0.5); },
  // יש מי שצדק: מחיאות כפיים ונצנוצים
  cheer() {
    applause(0, 2.2, 0.24);
    [72, 76, 79, 84, 88, 91].forEach((n, i) => bell(n, i * 0.07, 0.08, 1));
  },
  // אף אחד לא צדק: טרומבון עצוב שיורד, בחיוך
  aww() {
    [[55, 0], [54, 0.35], [53, 0.7]].forEach(([n, at]) => brass(n, at, 0.3, 0.1));
    brass(52, 1.05, 0.9, 0.1);
    timpani(40, 1.05, 0.2, 1);
  },
  // טבלת המובילים: תרועה קצרה עם תופים
  leaders() {
    [0, 0.14, 0.28].forEach((t) => { snare(t, 0.2); brass(67, t, 0.13); });
    [72, 76, 79].forEach((n) => brass(n, 0.42, 0.75, 0.08));
    kick(0.42); crash(0.42, 0.16, 1.6); timpani(36, 0.42, 0.4);
  },
  // פודיום: תרועת ניצחון מלאה, תופים, מצלה ומחיאות כפיים
  fanfare() {
    const mel = [[67, 0, 0.16], [72, 0.18, 0.16], [76, 0.36, 0.16], [79, 0.54, 0.5], [76, 1.08, 0.16], [79, 1.26, 1.2]];
    mel.forEach(([n, at, d]) => { brass(n, at, d, 0.1); brass(n - 12, at, d, 0.06); });
    [48, 55, 60, 64].forEach((n) => brass(n, 1.26, 1.2, 0.05));
    [0, 0.18, 0.36].forEach((t) => snare(t, 0.22));
    for (let t = 0.54; t < 1.05; t += 0.04) snare(t, 0.1 + (t - 0.54) * 0.4);
    kick(1.26, 0.7); timpani(36, 1.26, 0.5, 2); crash(1.26, 0.28, 2.6);
    [84, 88, 91, 96].forEach((n, i) => bell(n, 1.3 + i * 0.08, 0.07, 1.5));
    applause(1.4, 3, 0.26);
  },
};

// מנגן צליל לפי שם. בשקט אם אין הרשאה, אם המנחה כיבה צלילים, או אם החלון מוסתר.
export function play(name, ...args) {
  if (muted || !isReady() || document.hidden) return;
  try { SOUNDS[name]?.(...args); } catch {}
}
