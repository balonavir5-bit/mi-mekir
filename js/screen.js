import { callApi } from "./api.js?v=m15";
import { listenToGame, startPolling } from "./realtime.js?v=m15";
import { renderLobby, winnersRow, avatarTile, bump, codeFromUrl } from "./ui.js?v=m15";
import { h, shape, rangeLabel, rangeWithUnit, betPrompt, betHint, questionBox, betHead, timerRing, stateRing, countUp, wait, syncClock, leaderboard, confetti, fmt, remainingMs } from "./game-ui.js?v=m15";
import { unlock, isReady, isMuted, setMuted, play } from "./sfx.js?v=m18";

const $ = (id) => document.getElementById(id);
const code = codeFromUrl();
let state = null;
let counts = { count: 0, answered: 0, bet_count: 0 };
let ring = null;
let lastIndex = -1;
let seq = 0;           // מונה רינדור: חשיפה ישנה שעוד רצה לא תנגן צלילים אחרי שהשלב התחלף
let soundKey = null;   // השלב האחרון שניגן צליל, כדי לא לנגן שוב באותו שלב
let tickTimer = null;  // ספירה לאחור קולית ב-5 השניות האחרונות

// צלילים: המנחה מפעיל ומכבה מהקונסולה. הדפדפן מאפשר צליל רק אחרי לחיצה על המסך,
// לכן עד הלחיצה הראשונה מוצג כפתור צהוב. אחריו רק אייקון קטן שמראה את המצב.
function soundBtn() {
  const b = $("sound");
  if (!b) return;
  if (isMuted()) { b.textContent = "🔇"; b.title = "הצלילים כבויים (אפשר להפעיל בקונסולת המנחה)"; b.classList.remove("ask"); }
  else if (!isReady()) { b.textContent = "🔈 לחצו להפעלת צלילים"; b.classList.add("ask"); }
  else { b.textContent = "🔊"; b.title = "הצלילים פועלים (אפשר לכבות בקונסולת המנחה)"; b.classList.remove("ask"); }
}
function setSound(on) { setMuted(on === false); soundBtn(); }
function wakeAudio() { if (!isReady()) { unlock(); setTimeout(soundBtn, 300); } }
addEventListener("pointerdown", wakeAudio);
addEventListener("keydown", wakeAudio);
document.addEventListener("DOMContentLoaded", () => {
  soundBtn();
  $("sound")?.addEventListener("click", (e) => e.stopPropagation()); // לא להחליף בין פודיום לאלופים
});

const PHASE_SOUND = { question_ready: "whoosh", answering: "question", answering_ended: "lock", betting: "bet", betting_ended: "lock", reveal_bets: "bars", leaderboard: "leaders" };

// מנגן את צליל השלב פעם אחת כשהשלב מתחלף. מחזיר true אם זה שלב חדש (ולא הטעינה הראשונה של המסך).
function phaseSound(s) {
  const key = `${s.status}|${s.index}|${s.phase}|${!!s.show_awards}`;
  if (key === soundKey) return false;
  const first = soundKey === null;
  soundKey = key;
  if (first) return false; // אחרי רענון של המסך לא מנגנים את השלב הנוכחי
  if (s.status === "ended") play(s.show_awards ? "leaders" : "fanfare");
  else if (PHASE_SOUND[s.phase]) play(PHASE_SOUND[s.phase]);
  return true;
}

// טיק בכל שנייה מ-5 עד 1, כל עוד הטיימר רץ ולא מושהה.
function startTicks(s) {
  let last = null;
  tickTimer = setInterval(() => {
    if (s.paused) return;
    const sec = Math.ceil(remainingMs(s.phase_ends_at) / 1000);
    if (sec !== last && sec >= 1 && sec <= 5) play("tick", sec === 1);
    last = sec;
  }, 100);
}

function renderQr(url) {
  if (!window.qrcode) { $("qr").textContent = url; $("qr").style.lineHeight = "1.4"; return; }
  const qr = window.qrcode(0, "M");
  qr.addData(url);
  qr.make();
  $("qr").innerHTML = qr.createSvgTag({ cellSize: 8, margin: 0, scalable: true });
}

const TROPHY = () => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 64 64");
  s.innerHTML = '<path d="M18 6h28v14c0 9-6 16-14 16S18 29 18 20z" fill="#FFC531"/><path d="M18 11H8c0 9 4 14 11 15M46 11h10c0 9-4 14-11 15" fill="none" stroke="#FFC531" stroke-width="4" stroke-linecap="round"/><rect x="28" y="36" width="8" height="10" fill="#FFC531"/><rect x="18" y="46" width="28" height="8" rx="3" fill="#FF7A2F"/><path d="M27 15l5-4 5 4-2 7h-6z" fill="#FFF4E2" opacity=".85"/>';
  return s;
};

function setBg(kind) {
  document.body.classList.remove("ph-quiet", "ph-truth");
  if (kind) document.body.classList.add("ph-" + kind);
}

// רצועת רסטר נקודות שעוברת על המסך במעבר בין שאלות.
function band() {
  const b = h("div", { class: "dots-band", "aria-hidden": "true" });
  document.body.append(b);
  setTimeout(() => b.remove(), 950);
}

// גיבוי לנעילה: כשהזמן נגמר, גם מסך הקהל מבקש לנעול.
const pausedTag = (s) => s.paused ? h("span", { class: "tag", style: "background:var(--sun);font-size:18px;padding:6px 16px" }, "⏸ מושהה") : "";

function lockSoon() {
  setTimeout(() => callApi("host_lock", { code }), 700 + Math.random() * 600);
}

function top() {
  return h("div", { style: "display:flex;justify-content:space-between;font:700 18px Rubik;color:var(--lav)" },
    h("span", {}, "שאלה ", h("span", { class: "ltr" }, `${state.index + 1}/${state.total}`)), h("span", {}, $("gname").textContent));
}

// פודיום: מקום שני משמאל, ראשון באמצע (הכי גבוה, עם גביע), שלישי מימין.
function podium(top) {
  const first = top.filter((p) => p.rank === 1);
  const spot = (p, place) => p
    ? h("div", { class: `pod pod${place}` },
        place === 1 ? h("div", { class: "trophy", "aria-hidden": "true" }, TROPHY()) : "",
        avatarTile(p.nickname, p.av, { size: place === 1 ? 120 : 92 }),
        h("p", { class: "pod-name" }, p.nickname),
        h("p", { class: "pod-score" }, h("span", { class: "ltr" }, fmt(p.score)), " נק׳"),
        h("div", { class: "pod-block" }, h("span", { class: "ltr" }, String(p.rank))))
    : h("div", { class: `pod pod${place} empty` });
  const [a, b, c] = top;
  return h("div", { class: "podium-wrap" },
    h("p", { class: "champ-title" }, "אלופי המשחק"),
    h("div", { class: "podium" }, spot(b, 2), spot(a, 1), spot(c, 3)));
}

// אלופים נוספים: שלושה כרטיסים. כרטיס בלי זוכה לא מוצג.
function awardsView(aw) {
  if (!aw) return null;
  const cards = [
    ["bets", "🎯", "מלך ההימורים", (v) => `${v} הימורים נכונים`],
    ["bonus", "⚡", "הכי מהיר", (v) => `${fmt(v)} נקודות בונוס מהירות`],
    ["yes", "👍", 'מלך ה"כן"', (v, n) => `${n > 1 ? "ענו" : "ענה"} "כן" ${v} פעמים`],
  ].filter(([k]) => aw[k]).map(([k, icon, title, line], i) => {
    const a = aw[k];
    return h("div", { class: `award c${[2, 1, 0][i]}`, style: `--d:${0.2 + i * 0.35}s` },
      h("div", { class: "award-icon", "aria-hidden": "true" }, icon),
      h("p", { class: "award-title" }, title),
      h("div", { style: "display:flex;gap:10px;justify-content:center" }, a.players.map((p) => avatarTile(p.nickname, p.av, { size: a.players.length > 1 ? 64 : 88 }))),
      h("p", { class: "award-name" }, a.players.map((p) => p.nickname).join(" & ") + (a.more ? ` ועוד ${a.more}` : "")),
      h("p", { class: "award-line" }, line(a.value, a.players.length)));
  });
  if (!cards.length) return null;
  return h("div", { style: "display:grid;gap:clamp(18px,4vh,40px);justify-items:center;width:100%" },
    h("h1", { class: "brand", style: "font-size:clamp(44px,6.5vw,84px);text-shadow:0 6px 0 var(--mag);text-align:center" }, "אלופים נוספים"),
    h("div", { class: "awards" }, cards));
}

async function render() {
  const s = state;
  const box = $("round");
  const my = ++seq;
  const alive = () => my === seq;
  if (ring) { ring.stop?.(); ring = null; }
  clearInterval(tickTimer);
  const newPhase = s.status !== "lobby" && phaseSound(s);
  if ((s.phase === "answering" || s.phase === "betting") && s.status === "live") startTicks(s);
  box.replaceChildren();
  box.classList.remove("screen-in"); void box.offsetWidth; box.classList.add("screen-in");

  if (s.status === "lobby") return;
  $("lobby").classList.add("hidden");
  $("started").classList.add("hidden");
  box.classList.remove("hidden");

  if (s.status === "ended") {
    // סיום: פודיום של שלושת הראשונים עם גביע למקום הראשון, ואחריו מסך "אלופים נוספים".
    // לחיצה על המסך (או מקש רווח) עוברת בין שני המסכים.
    setBg("truth");
    const top = s.top || [];
    if (!top.length || !top[0].score) {
      box.append(h("div", { style: "text-align:center;display:grid;gap:22px;justify-items:center;max-width:900px;margin:0 auto;width:100%" },
        h("h1", { class: "brand", style: "font-size:clamp(52px,8vw,100px);text-shadow:0 6px 0 var(--mag)" }, "המשחק נגמר!"),
        top.length ? leaderboard(top, { big: true }) : ""));
      return;
    }
    // "אלופים נוספים" מוצג רק אחרי לחיצה של המנחה בקונסולה.
    const awards = s.show_awards ? awardsView(s.awards) : null;
    box.append(awards || podium(top));
    confetti(awards ? 60 : 140);
    return;
  }

  const q = s.question;
  const p = s.phase;
  if (s.index !== lastIndex) { if (lastIndex !== -1) band(); lastIndex = s.index; }
  box.append(top());

  if (p === "question_ready") {
    setBg(null);
    box.append(h("div", { style: "text-align:center;display:grid;gap:18px;padding:8vh 0" },
      h("p", { style: "font:800 28px Rubik;color:var(--sun)" }, "שאלה ", h("span", { class: "ltr" }, `${s.index + 1}`), " מתוך ", h("span", { class: "ltr" }, `${s.total}`)),
      h("h1", { class: "brand", style: "font-size:clamp(48px,8vw,96px)" }, "מתכוננים…")));
    return;
  }

  if (p === "answering" || p === "answering_ended") {
    setBg(p === "answering_ended" ? "quiet" : null);
    const live = p === "answering";
    if (live) ring = stateRing(s, lockSoon);
    box.append(
      h("span", { class: "tag", style: "justify-self:center" }, live ? "שלב 1 · עונים" : "התשובות ננעלו"),
      h("h1", { style: "font-size:clamp(34px,5vw,64px);text-align:center;line-height:1.2" }, q.text),
      h("div", { style: "display:flex;justify-content:center;gap:40px;align-items:center" },
        ring || h("div", { class: "tile", style: "background:var(--sun)" }, "🔒"), pausedTag(s),
        h("p", { style: "font:800 clamp(22px,2.6vw,34px) Rubik" }, h("span", { id: "ans", class: "ltr" }, `${counts.answered}/${counts.count}`), " ענו")));
    return;
  }

  if (p === "betting" || p === "betting_ended") {
    const live = p === "betting";
    setBg(live ? null : "quiet");
    if (live) ring = stateRing(s, lockSoon);
    const opts = h("div", { class: "opts grid2" });
    s.ranges.forEach((r, i) => opts.append(h("div", { class: `opt c${i}`, style: "font-size:clamp(26px,3.4vw,44px);cursor:default" }, shape(i), rangeWithUnit(r))));
    box.append(
      h("span", { class: "tag", style: "justify-self:center;background:var(--mag);color:var(--deep)" }, live ? "שלב 2 · הימור" : "ההימורים ננעלו!"),
      ...betHead(q, { h1Style: "font-size:clamp(32px,4.6vw,58px);text-align:center;line-height:1.2", suffix: live ? " תהמרו עכשיו!" : "" }),
      betHint(q, s.players_n),
      opts,
      h("div", { style: "display:flex;justify-content:center;gap:40px;align-items:center" },
        ring || "", pausedTag(s), h("p", { style: "font:800 clamp(22px,2.6vw,34px) Rubik" }, h("span", { id: "bets", class: "ltr" }, `${counts.bet_count}/${counts.count}`), " הימרו")));
    return;
  }

  if (p === "leaderboard") {
    setBg(null);
    box.append(h("div", { style: "display:grid;gap:22px;justify-items:center;max-width:900px;margin:0 auto;width:100%" },
      h("span", { class: "tag", style: "background:var(--sun)" }, "אחרי שאלה ", h("span", { class: "ltr" }, String(s.index + 1))),
      h("h1", { class: "brand", style: "font-size:clamp(44px,6vw,80px)" }, "המובילים האלופים"),
      leaderboard(s.top || [], { big: true })));
    return;
  }

  if (p === "reveal_bets" || p === "reveal_truth") {
    const truth = p === "reveal_truth";
    setBg(truth ? "truth" : "quiet");
    if (truth) {
      // סדר החשיפה, כל מספר פעם אחת: א. הטווח הנכון בגדול. ב. כמה ענו "כן" (או נכון). ג. כמה שחקנים צדקו.
      const know = q.type === "knowledge";
      const cr = s.ranges[s.correct_range];
      const single = cr.max !== null && cr.min === cr.max;
      const answer = h("div", { class: "hidden", style: "display:grid;gap:12px;justify-items:center" },
        know ? h("p", { class: "truth-option" }, "התשובה: ", q.options[s.correct_option], " ✓") : "",
        h("div", { class: `chip c${s.correct_range} truth-range` }, shape(s.correct_range),
          // טווח של מספר אחד (משחק קטן): אותו מספר הוא גם כמה ענו, אז מציגים אותו פעם אחת בלבד.
          single
            ? h("span", {}, h("span", { class: "ltr" }, rangeLabel(cr)), s.truth === 1 ? (know ? " ענה נכון!" : ' ענה "כן"!') : (know ? " ענו נכון!" : ' ענו "כן"!'))
            : h("span", {}, "הטווח הנכון: ", h("span", { class: "ltr" }, rangeLabel(cr)))));
      const num = h("span", { class: "ltr" }, "0");
      const count = h("p", { class: "hidden truth-count" }, num, s.truth === 1 ? (know ? " ענה נכון!" : ' ענה "כן"!') : (know ? " ענו נכון!" : ' ענו "כן"!'));
      // "מי צדק?": המספר, ומתחתיו הדמויות של מי שצדק.
      const w = s.winners || 0;
      const winners = h("div", { class: "hidden" },
        h("p", { class: "truth-winners" },
          w === 0 ? "אף אחד לא צדק הפעם"
            : w === 1 ? "שחקן אחד צדק 🎉"
            : [h("span", { class: "ltr", style: "color:var(--teal)" }, String(w)), " שחקנים צדקו 🎉"]),
        (s.winners_list || []).length ? winnersRow(s.winners_list, w) : "");
      box.append(h("p", { style: "text-align:center;font:500 clamp(18px,2vw,24px) Heebo;color:var(--lav)" }, q.text),
        h("div", { style: "text-align:center;display:grid;gap:clamp(14px,3vh,30px);justify-items:center" }, answer, count, winners));
      // צלילי החשיפה רק כשהשלב חדש, לא כשהמסך מצייר אותו שוב.
      const sfx = (name, ...a) => newPhase && play(name, ...a);
      sfx("drumroll", 0.75);
      await wait(700);
      if (!alive()) return;
      answer.classList.remove("hidden"); answer.classList.add("rise");
      sfx("reveal");
      await wait(1100);
      if (!alive()) return;
      if (!single) {
        count.classList.remove("hidden"); count.classList.add("rise");
        await wait(300);
        await countUp(num, s.truth);
        if (!alive()) return;
        sfx("pop");
        await wait(500);
        if (!alive()) return;
      }
      winners.classList.remove("hidden"); winners.classList.add("rise");
      sfx(w ? "cheer" : "aww");
      return;
    }
    const max = Math.max(1, ...s.bets);
    const cols = `--n:${s.bets.length}`;
    const bars = h("div", { class: "bars", style: cols });
    s.bets.forEach((v, i) => bars.append(h("div", { class: `bar c${i}`, style: `--h:${Math.max(3, Math.round((v / max) * 85))}%;--d:${i * 0.12}s` },
      h("b", { class: "rwu" }, h("span", { class: "ltr" }, String(v)), " ", h("span", { class: "unit" }, v === 1 ? "מהמר" : "מהמרים")))));
    const legend = h("div", { class: "legend", style: cols });
    s.ranges.forEach((r, i) => legend.append(h("span", {}, h("i", { class: `c${i}`, style: "background:none;display:inline-flex" }, shape(i)), rangeWithUnit(r))));
    legend.querySelectorAll("i").forEach((el, i) => (el.style.color = ["var(--mag)", "var(--sun)", "var(--teal)", "var(--orange)"][i]));
    box.append(
      h("div", { style: "text-align:center;display:grid;gap:8px" },
        h("h1", { style: "font-size:clamp(30px,4vw,52px)" }, "גרף ההימורים"),
        h("p", { style: "font:700 clamp(20px,2.4vw,30px) Rubik;color:var(--sun)" }, q.type === "knowledge" ? "כמה ענו נכון על השאלה:" : 'כמה ענו "כן" על השאלה:'),
        h("p", { style: "font:500 clamp(20px,2.4vw,30px) Heebo" }, q.text)),
      bars, legend);
  }
}

function setState(s) {
  syncClock(s.server_now);
  if (s.sound !== undefined) setSound(s.sound);
  if (s.answered !== undefined) counts.answered = s.answered;
  if (s.bet_count !== undefined) counts.bet_count = s.bet_count;
  if (s.index !== state?.index) { counts.answered = s.answered ?? 0; counts.bet_count = s.bet_count ?? 0; }
  state = s;
  render();
}

async function init() {
  if (!code) {
    $("none").textContent = "פתחו את המסך הזה מקונסולת המנחה.";
    $("none").classList.remove("hidden");
    return;
  }
  const r = await callApi("public_state", { code });
  if (!r.ok) {
    $("none").textContent = r.error === "game_not_found" ? "לא נמצא משחק עם הקוד הזה." : "אין חיבור לשרת.";
    $("none").classList.remove("hidden");
    return;
  }
  $("gname").textContent = r.game.name;
  $("code").textContent = r.game.code;
  $("count").textContent = r.count;
  counts.count = r.count;
  renderLobby($("avs"), r.players, { pop: false, full: true });
  renderQr(new URL(`index.html?code=${r.game.code}`, location.href).href);
  // כתובת קצרה לאתר, למי שלא מצליח לסרוק.
  $("siteUrl").textContent = "bit.ly/mi-mekir";

  if (r.state?.sound !== undefined) setSound(r.state.sound);
  if (r.game.status === "lobby") $("lobby").classList.remove("hidden");
  else setState(r.state);

  startPolling(async () => {
    const p = await callApi("public_state", { code });
    if (!p.ok) return;
    if (p.state?.sound !== undefined) setSound(p.state.sound);
    if (p.game.status === "lobby") {
      // גיבוי ל-Realtime: מצטרפים חדשים והחלפות דמות.
      counts.count = p.count;
      if ($("count").textContent !== String(p.count)) { if (p.count > Number($("count").textContent)) play("join"); bump($("count"), p.count); }
      renderLobby($("avs"), p.players, { full: true });
      return;
    }
    const s = p.state;
    counts.count = p.count;
    if (state && s.status === state.status && s.phase === state.phase && s.index === state.index && s.paused === state.paused && s.phase_ends_at === state.phase_ends_at && !!s.show_awards === !!state.show_awards) return;
    setState(s);
  });

  listenToGame(code, (event, payload) => {
    if (event === "sound") setSound(payload.on);
    if (event === "player_joined") {
      play("join");
      counts.count = payload.count;
      bump($("count"), payload.count);
      renderLobby($("avs"), [{ nickname: payload.nickname, av: payload.av ?? null }]);
    }
    if (event === "player_avatar") renderLobby($("avs"), [{ nickname: payload.nickname, av: payload.av }]);
    if (event === "game_started") { counts.count = payload.count; $("lobby").classList.add("hidden"); play("start"); }
    if (event === "state") setState(payload);
    if (event === "counts") {
      if (payload.answered !== undefined) { counts.answered = payload.answered; const el = $("ans"); if (el) bump(el, `${counts.answered}/${counts.count}`); }
      if (payload.bet_count !== undefined) { counts.bet_count = payload.bet_count; const el = $("bets"); if (el) bump(el, `${counts.bet_count}/${counts.count}`); }
    }
  }, undefined, { staff: true });
}

init();
