import { callApi } from "./api.js?v=m15";
import { listenToGame, startPolling } from "./realtime.js?v=m15";
import { bump, errorText, codeFromUrl, avatarTile } from "./ui.js?v=m15";
import { h, shape, rangeLabel, rangeWithUnit, betPrompt, betHint, questionBox, betHead, timerRing, stateRing, syncClock, confetti, floatPoints, moveBadge, fmt } from "./game-ui.js?v=m15";

const $ = (id) => document.getElementById(id);
const tokenKey = (code) => `mmk:${code}`;
const LOCK_SVG = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="4.5" y="10.5" width="15" height="11" rx="3"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/></g></svg>';
const STAR_SVG = '<svg viewBox="0 0 24 24"><path d="m12 2 2.9 6.6 7.1.6-5.4 4.7 1.6 7L12 17.3 5.8 21l1.6-7L2 9.2l7.1-.6z" fill="currentColor"/></svg>';
const EYE_SVG = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="2.2"><path d="M2 12s3.8-7 10-7 10 7 10 7-3.8 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></g></svg>';

let code = null, token = null, me = null;
let state = null;
let mine = { index: -1, answer: null, bet: null };
let ring = null;
let myScore = 0;
let result = null;      // התוצאה האישית מהשרת: { index, total, rank, prev_rank, of, round }
let loading = -1;       // אינדקס השאלה שהתוצאה שלה בטעינה
let celebrated = -1;    // באיזו שאלה כבר הופיע קונפטי

async function loadResult(index) {
  if (loading === index) return;
  loading = index;
  const r = await callApi("my_result", { code, token });
  loading = -1;
  if (!r.ok || r.index !== state?.index) return;
  result = r;
  myScore = r.total;
  render();
}

function placeCard(r) {
  if (!r?.rank) return "";
  return h("div", { class: "place" },
    h("span", {}, "אתם במקום ", h("b", { class: "ltr" }, String(r.rank)), " מתוך ", h("span", { class: "ltr" }, String(r.of || "?"))),
    moveBadge(r.rank, r.prev_rank));
}

function tile(svg, color, extra = "") {
  const t = h("div", { class: "tile " + extra, style: `background:${color}` });
  t.innerHTML = svg;
  return t;
}

function header() {
  return h("div", { style: "width:100%;display:flex;justify-content:space-between;font:700 14px Rubik;opacity:.85" },
    h("span", {}, "שאלה ", h("span", { class: "ltr" }, `${state.index + 1}/${state.total}`)),
    h("span", { style: "display:flex;gap:8px;align-items:center" }, me, h("span", { class: "hscore ltr" }, fmt(myScore))));
}

function setBg(kind) {
  document.body.classList.remove("ph-betting", "ph-locked", "ph-quiet");
  if (kind) document.body.classList.add("ph-" + kind);
}

// ---------- ניתוק וחיבור מחדש ----------

let pending = null; // בחירה שנשלחה בלי חיבור: { field, option, index }

function setNet(ok) {
  $("netBanner").classList.toggle("hidden", ok);
}

// שולחים שוב בחירה שלא הגיעה לשרת. אם היא כבר הגיעה, השרת עונה "already" ולא סופר פעמיים.
async function retryPending() {
  if (!pending || !state) return;
  const phase = pending.field === "answer" ? "answering" : "betting";
  if (state.index !== pending.index || state.phase !== phase) {
    if (state.index === pending.index) {
      // השלב נסגר בזמן הניתוק. בודקים בשרת אם הבחירה בכל זאת נקלטה.
      const r = await callApi("rejoin", { code, token });
      if (r.ok) { mine[pending.field] = r.mine[pending.field] ?? "late"; pending = null; render(); }
    } else pending = null;
    return;
  }
  const r = await callApi(pending.field === "answer" ? "submit_answer" : "submit_bet", { code, token, option: pending.option });
  if (r.error === "network") return;
  setNet(true);
  if (!r.ok && (r.error === "time_up" || r.error === "phase_closed")) {
    // ייתכן שהבחירה המקורית כן הגיעה לפני הניתוק. השרת יודע.
    const me = await callApi("rejoin", { code, token });
    mine[pending.field] = me.ok && me.mine[pending.field] !== null ? me.mine[pending.field] : "late";
  }
  pending = null;
  render();
}

async function choose(field, option, btn) {
  if (mine[field] !== null) return;
  mine[field] = option;
  btn.classList.add("sel");
  const r = await callApi(field === "answer" ? "submit_answer" : "submit_bet", { code, token, option });
  if (r.error === "network") {
    // אין חיבור: הבחירה נשמרת בטלפון ונשלחת שוב ברגע שהחיבור חוזר.
    pending = { field, option, index: state.index };
    setNet(false);
    render();
    return;
  }
  setNet(true);
  if (!r.ok) {
    mine[field] = null;
    btn.classList.remove("sel");
    if (r.error === "time_up" || r.error === "phase_closed") { mine[field] = "late"; }
  }
  render();
}

function render() {
  const play = $("play");
  if (ring) { ring.stop?.(); ring = null; }
  play.replaceChildren();
  play.classList.remove("screen-in"); void play.offsetWidth; play.classList.add("screen-in");
  if (!state || state.status === "lobby") return;

  if (state.status === "ended") {
    setBg(null);
    if (!result) loadResult(state.index);
    const first = result?.rank === 1;
    play.append(h("div", { style: "height:30px" }),
      first ? tile(STAR_SVG, "var(--sun)", "shake") : "",
      h("h1", { class: "brand", style: "font-size:40px" }, first ? "ניצחתם!" : "המשחק נגמר!"),
      result ? h("p", { style: "font:800 20px Rubik" }, "ניקוד סופי: ", h("span", { class: "ltr" }, fmt(result.total))) : "",
      result?.rank ? h("div", { class: "place" }, h("span", {}, "סיימתם במקום ", h("b", { class: "ltr" }, String(result.rank)), " מתוך ", h("span", { class: "ltr" }, String(result.of || "?")))) : "",
      h("p", { class: "muted" }, "תודה ששיחקתם!"));
    if (first && celebrated !== "end") { celebrated = "end"; confetti(120); }
    return;
  }

  const p = state.phase;
  const q = state.question;
  play.append(header());

  if (p === "question_ready") {
    setBg(null);
    play.append(h("div", { style: "height:30px" }), h("span", { class: "tag" }, "מתכוננים…"),
      h("h1", { style: "font-size:28px" }, "השאלה הבאה בדרך"), h("p", { class: "muted" }, "הסתכלו על המסך הגדול."));
    return;
  }

  if (p === "answering") {
    if (mine.answer !== null) return renderLocked("הבחירה ננעלה ✓", mine.answer === "late" ? "הזמן נגמר." : `עניתם: ${q.options[mine.answer]}`, "עוד רגע מתחיל ההימור. תחשבו כמה אנשים כאן ענו כמוכם…");
    setBg(null);
    ring = stateRing(state);
    // הכפתורים צמודים לשאלה, ומעליה הטיימר. משפט קצר מסביר שאין כאן תשובה נכונה.
    play.append(h("span", { class: "tag" }, state.paused ? "⏸ המנחה השהה את הזמן" : "שלב 1 · עונים על עצמכם"), ring,
      h("h1", { style: "font-size:26px;line-height:1.25" }, q.text),
      h("p", { class: "answer-hint" }, q.type === "yes_no" ? "אין תשובה נכונה, ענו על עצמכם" : "בחרו את התשובה שנראית לכם נכונה"));
    if (q.type === "yes_no") {
      const yn = h("div", { class: "yn" });
      [["כן", 2], ["לא", 0]].forEach(([label, c], i) => {
        const b = h("button", { class: `opt c${c}`, type: "button" }, label);
        b.addEventListener("click", () => choose("answer", i, b));
        yn.append(b);
      });
      play.append(yn);
    } else {
      const box = h("div", { class: "opts" });
      q.options.forEach((label, i) => {
        const b = h("button", { class: `opt c${i % 4}`, type: "button" }, shape(i % 4), label);
        b.addEventListener("click", () => choose("answer", i, b));
        box.append(b);
      });
      play.append(box);
    }
    return;
  }

  if (p === "answering_ended") {
    if (mine.answer === null || mine.answer === "late") return renderLocked("הזמן נגמר", "לא נבחרה תשובה הפעם.", "אפשר עדיין להמר בשלב הבא!", true);
    return renderLocked("הבחירה ננעלה ✓", `עניתם: ${q.options[mine.answer]}`, "עוד רגע מתחיל ההימור…");
  }

  if (p === "betting") {
    if (mine.bet !== null && mine.bet !== "late") return renderBetLocked();
    if (mine.bet === "late") return renderLocked("הזמן נגמר", "לא נבחר הימור הפעם.", "", true);
    setBg("betting");
    ring = stateRing(state);
    ring.classList.add("ring-sun");
    const box = h("div", { class: "opts" });
    state.ranges.forEach((r, i) => {
      const b = h("button", { class: `opt c${i}`, type: "button" }, shape(i), rangeWithUnit(r));
      b.addEventListener("click", () => choose("bet", i, b));
      box.append(b);
    });
    play.append(h("span", { class: "tag" }, "שלב 2 · הימור"), ...betHead(q, { h1Style: "font-size:26px;line-height:1.25" }),
      betHint(q, state.players_n), ring, box);
    return;
  }

  if (p === "betting_ended" || p === "reveal_bets") {
    if (mine.bet === null || mine.bet === "late") return renderLocked("ההימור נסגר", "לא נבחר הימור הפעם.", "הסתכלו על המסך הגדול…", true);
    return renderBetLocked();
  }

  if (p === "reveal_truth" || p === "leaderboard") {
    if (!result || result.index !== state.index || !result.round) {
      loadResult(state.index);
      setBg("quiet");
      play.append(h("div", { style: "height:40px" }), h("p", { class: "muted" }, "בודקים את התוצאה שלכם…"));
      return;
    }
    const rd = result.round;
    if (p === "leaderboard") {
      setBg(null);
      play.append(h("div", { style: "height:24px" }), h("span", { class: "tag" }, "המובילים על המסך"),
        h("h1", { style: "font-size:30px" }, "הניקוד שלכם: ", h("span", { class: "ltr" }, fmt(result.total))),
        placeCard(result), h("p", { class: "muted" }, "הסתכלו על המסך הגדול…"));
      return;
    }
    const right = rd.correct;
    setBg(right ? "locked" : null);
    const cr = state.ranges[state.correct_range];
    const out = [h("div", { style: "height:8px" }),
      tile(right ? STAR_SVG : EYE_SVG, right ? "var(--sun)" : "var(--lav)"),
      h("h1", { class: "brand", style: "font-size:44px" }, right ? "צדקתם!" : "הפעם לא צדקת"),
      h("p", { style: "font:800 18px Rubik" }, "התשובה: ", h("span", { class: "ltr" }, String(state.truth)), " · ",
        h("span", { class: `chip c${state.correct_range}` }, shape(state.correct_range), rangeWithUnit(cr)))];
    if (right) {
      const card = h("div", { class: "score-card" },
        h("div", { class: "row" }, h("span", {}, "הימור נכון"), h("span", { class: "ltr" }, "+" + fmt(rd.base))),
        h("div", { class: "row" }, h("span", {}, "בונוס מהירות"), h("span", { class: "ltr" }, "+" + fmt(rd.bonus))),
        h("div", { class: "row", style: "align-items:baseline" }, h("span", {}, "בסבב הזה"), h("b", { class: "sum ltr" }, "+" + fmt(rd.points))));
      out.push(card);
      if (celebrated !== state.index) {
        celebrated = state.index;
        confetti();
        setTimeout(() => floatPoints(card, "+" + fmt(rd.points)), 300);
      }
    } else {
      out.push(h("p", { class: "muted" }, rd.bet === null || rd.bet === undefined ? "לא הימרתם בסבב הזה." : "הפעם לא קיבלתם נקודות. בשאלה הבאה!"));
    }
    out.push(placeCard(result));
    play.append(...out);
    return;
  }
}

function renderLocked(title, line, sub, quiet = false) {
  setBg(quiet ? "quiet" : "locked");
  const play = $("play");
  play.append(h("div", { style: "height:30px" }), tile(LOCK_SVG, quiet ? "var(--lav)" : "var(--cream)", "shake"),
    h("h1", { style: "font-size:28px" }, title), h("p", { style: "font-weight:700" }, line), sub ? h("p", { class: "muted" }, sub) : "");
}

function renderBetLocked() {
  setBg(null);
  const r = state.ranges[mine.bet];
  const play = $("play");
  play.append(h("div", { style: "height:30px" }), tile(LOCK_SVG, "var(--sun)", "shake"), h("h1", { style: "font-size:28px" }, "ההימור ננעל!"),
    h("div", { class: `chip c${mine.bet}`, style: "font-size:22px;padding:10px 22px" }, shape(mine.bet), rangeWithUnit(r)),
    h("p", { class: "muted" }, "הסתכלו על המסך הגדול. החשיפה מתחילה…"));
}

function applyState(s) {
  syncClock(s.server_now);
  if (s.index !== mine.index) mine = { index: s.index, answer: null, bet: null };
  if (result && (result.index !== s.index || (s.status === "live" && s.phase !== "reveal_truth" && s.phase !== "leaderboard"))) result = null;
  state = s;
  if (s.status !== "lobby") {
    $("wait").classList.add("hidden");
    $("play").classList.remove("hidden");
  }
  render();
}

// הדמות שלי במסך ההמתנה, וכפתור "החלף דמות" (רק לפני שהמשחק מתחיל).
// לחיצה ראשונה מגרילה דמות חדשה. לחיצה נוספת מחזירה לדמות המקורית, וחוזר חלילה.
let myAv = null, swapped = false, onOriginal = true, started = false;
function showMyAvatar(spin = false) {
  const tile = avatarTile(me || "?", myAv);
  if (spin) tile.classList.add("spin");
  $("myAv").replaceChildren(tile);
  const canSwap = !started && Number.isInteger(myAv) && (!state || state.status === "lobby");
  $("swapAv").classList.toggle("hidden", !canSwap);
  $("swapNote").classList.toggle("hidden", !canSwap);
  $("swapAv").textContent = !swapped ? "🎲 החלף דמות" : onOriginal ? "🎲 חזרה לדמות החדשה" : "↩ חזרה לדמות המקורית";
  $("swapNote").textContent = !swapped ? "אפשר להחליף פעם אחת, ולחזור לדמות המקורית" : "אפשר לבחור אחת משתי הדמויות עד שהמשחק מתחיל";
}

$("swapAv").addEventListener("click", async () => {
  $("swapAv").disabled = true;
  const r = await callApi("swap_avatar", { code, token });
  $("swapAv").disabled = false;
  if (!r.ok) {
    if (r.error === "game_started") started = true;
    showMyAvatar();
    $("swapNote").classList.remove("hidden");
    $("swapNote").textContent = "✕ " + errorText(r.error);
    return;
  }
  myAv = r.av;
  swapped = true;
  onOriginal = !!r.original;
  showMyAvatar(true);
});

function showWaiting(nickname, count, status, av = null, didSwap = false, original = true) {
  me = nickname;
  myAv = Number.isInteger(av) ? av : null;
  swapped = !!didSwap;
  onOriginal = original !== false;
  started = status !== "lobby";
  showMyAvatar();
  $("join").classList.add("hidden");
  const w = $("wait");
  w.classList.remove("hidden");
  w.classList.add("screen-in");
  $("me").textContent = nickname;
  bump($("count"), count);
  if (status !== "lobby") $("waitText").textContent = "המשחק התחיל! השאלות יגיעו בקרוב.";
}

const sameStep = (a, b) => a && b && a.status === b.status && a.phase === b.phase && a.index === b.index && a.paused === b.paused && a.phase_ends_at === b.phase_ends_at;

// גיבוי לחיבור החי: אם הודעה מהשרת לא הגיעה, בודקים בעצמנו כל כמה שניות.
async function poll() {
  if (document.hidden || !token || state?.status === "ended") return;
  const r = await callApi("rejoin", { code, token });
  setNet(r.error !== "network");
  if (r.ok && r.score !== undefined && r.score !== myScore && !result) myScore = r.score;
  if (pending) await retryPending();
  // מונה השחקנים במסך ההמתנה מתעדכן מהבדיקה הזו (הודעות ההצטרפות נשלחות רק למסך הגדול)
  if (r.ok && r.game?.status === "lobby" && $("count").textContent !== String(r.count)) bump($("count"), r.count);
  if (!r.ok || sameStep(r.state, state)) return;
  if (r.state.status === "lobby") return;
  if (r.state.index !== mine.index) mine = { index: r.state.index, answer: null, bet: null };
  if (r.mine.answer !== null) mine.answer = r.mine.answer;
  if (r.mine.bet !== null) mine.bet = r.mine.bet;
  applyState(r.state);
}

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  listenToGame(code, (event, payload) => {
    if (event === "game_started") { started = true; $("swapAv").classList.add("hidden"); $("swapNote").classList.add("hidden"); }
    if (event === "state") applyState(payload);
  });
  startPolling(poll, 2000, 6000);
  addEventListener("online", poll);
  addEventListener("offline", () => setNet(false));
  document.addEventListener("visibilitychange", poll);
}

async function tryRejoin() {
  token = localStorage.getItem(tokenKey(code));
  if (!token) return false;
  const r = await callApi("rejoin", { code, token });
  if (r.error === "network") {
    // נפתח בלי חיבור: מחכים ומנסים שוב, בלי לאבד את הכינוי.
    setNet(false);
    await new Promise((res) => setTimeout(res, 2000));
    return tryRejoin();
  }
  setNet(true);
  if (!r.ok) {
    if (r.error === "player_not_found" || r.error === "game_not_found") localStorage.removeItem(tokenKey(code));
    return false;
  }
  myScore = r.score || 0;
  showWaiting(r.nickname, r.count, r.game.status, r.av, r.swapped, r.original);
  mine = { index: r.state.index, answer: r.mine.answer, bet: r.mine.bet };
  listen();
  if (r.game.status !== "lobby") applyState(r.state);
  return true;
}

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const c = $("code").value.replace(/\D/g, "");
  const nickname = $("nick").value.trim();
  $("err").textContent = "";
  $("code").classList.remove("err");
  $("nick").classList.remove("err");
  if (c.length !== 6) { $("code").classList.add("err"); $("err").textContent = "הקוד בן 6 ספרות."; return; }
  if (!nickname) { $("nick").classList.add("err"); $("err").textContent = errorText("nickname_empty"); return; }

  $("go").disabled = true;
  const r = await callApi("join", { code: c, nickname });
  $("go").disabled = false;
  if (!r.ok) {
    $(r.error?.startsWith("nickname") ? "nick" : "code").classList.add("err");
    $("err").textContent = "✕ " + errorText(r.error);
    return;
  }
  code = c;
  token = r.token;
  localStorage.setItem(tokenKey(code), token);
  showWaiting(r.nickname, r.count, r.game.status, r.av, r.swapped);
  listen();
});

code = codeFromUrl();
if (code) {
  $("code").value = code;
  if (!(await tryRejoin())) $("nick").focus();
}
