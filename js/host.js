import { callApi } from "./api.js?v=m15";
import { listenToGame, startPolling } from "./realtime.js?v=m15";
import { renderLobby, avatarMini, bump, errorText } from "./ui.js?v=m15";
import { syncClock, remainingMs, rangeLabel, h, moveBadge, fmt } from "./game-ui.js?v=m15";
import { signIn, signOut, accessToken, hostApi as rawHostApi } from "./auth.js?v=m15";
import { initBank, initGames, initDemo, showBank, showGames, showDemo } from "./host-bank.js?v=m15";

const $ = (id) => document.getElementById(id);
const SAVED = "mmk:host";

// כל קריאת מנחה: אם פג תוקף הכניסה, חוזרים למסך הכניסה.
export async function hostApi(action, data) {
  const r = await rawHostApi(action, data);
  if (!r.ok && (r.error === "auth_required" || r.error === "not_host")) showLogin(errorText(r.error));
  return r;
}

// ---------- כניסה וניווט ----------

function showLogin(msg = "") {
  $("app").classList.add("hidden");
  $("login").classList.remove("hidden");
  $("loginErr").textContent = msg ? "✕ " + msg : "";
}

async function showApp() {
  $("login").classList.add("hidden");
  $("app").classList.remove("hidden");
  $("app").classList.add("screen-in");
  const saved = localStorage.getItem(SAVED);
  if (saved && !code) await openGame(saved, { quiet: true });
  go(code ? "live" : "games");
}

export function go(tab) {
  document.querySelectorAll(".tab").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
  document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("hidden", p.id !== "tab-" + tab));
  if (tab === "bank") showBank();
  if (tab === "games") showGames();
  if (tab === "demo") showDemo();
}

document.querySelectorAll(".tab,[data-goto]").forEach((b) => b.addEventListener("click", () => go(b.dataset.tab || b.dataset.goto)));

$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("loginErr").textContent = "";
  $("loginBtn").disabled = true;
  const r = await signIn($("email").value.trim(), $("password").value);
  $("loginBtn").disabled = false;
  if (!r.ok) { $("loginErr").textContent = "✕ " + errorText(r.error); return; }
  // בדיקה שהמשתמש הוא באמת המנחה.
  const check = await rawHostApi("host_games");
  if (!check.ok) { await signOut(); showLogin(errorText(check.error)); return; }
  $("password").value = "";
  showApp();
});

$("logout").addEventListener("click", async () => { await signOut(); location.reload(); });

// ---------- משחק חי ----------

let code = null;
let state = null;
let counts = { count: 0, answered: 0, bet_count: 0 };
let tick = null;
let lockAsked = false;
let stopListen = null;
let poller = null;
let answers = null;

const NEXT = {
  question_ready: ["answering", "הצג שאלה והתחל טיימר"],
  answering_ended: ["betting", "פתח הימור"],
  betting_ended: ["reveal_bets", "חשוף גרף"],
  reveal_bets: ["reveal_truth", "חשוף אמת"],
  reveal_truth: ["leaderboard", "הצג מובילים"],
  leaderboard: ["next", "שאלה הבאה"],
};
// שלבי הסבב לפס ההתקדמות. כל שלב במשחק שייך לאחד מהם.
const STEPS = [
  ["שאלה", ["question_ready", "answering", "answering_ended"]],
  ["הימור", ["betting", "betting_ended"]],
  ["גרף ההימורים", ["reveal_bets"]],
  ["חשיפת האמת", ["reveal_truth"]],
  ["מובילים", ["leaderboard"]],
];
function renderSteps(phase) {
  const at = STEPS.findIndex(([, ps]) => ps.includes(phase));
  const out = [];
  STEPS.forEach(([name], i) => {
    if (i) out.push(h("span", { class: "arr" }, "←"));
    out.push(h("span", { class: `st${i === at ? " now" : i < at ? " done" : ""}` }, i < at ? "✓ " + name : name));
  });
  $("steps").replaceChildren(...out);
}
const PHASE_NAME = {
  question_ready: "מוכן לשאלה", answering: "עונים", answering_ended: "התשובות ננעלו",
  betting: "מהמרים", betting_ended: "ההימורים ננעלו", reveal_bets: "גרף ההימורים", reveal_truth: "האמת נחשפה", leaderboard: "מובילים",
};

function showStats() {
  $("sPlayers").textContent = counts.count;
  $("sAns").textContent = counts.answered;
  $("sBets").textContent = counts.bet_count;
  const p = state?.phase;
  const low = state?.status === "live" && (p === "answering" || p === "answering_ended") && counts.count > 0 && counts.answered < counts.count / 2;
  $("lowAlert").classList.toggle("hidden", !(low && p === "answering_ended"));
  $("sTruth").textContent = answers && answers.index === state?.index ? answers.truth : "–";
  $("sTruthLbl").textContent = answers?.question?.type === "knowledge" ? "ענו נכון (סודי)" : 'ענו "כן" (סודי)';
}

function runClock() {
  clearInterval(tick);
  $("clock").textContent = "";
  $("sLeft").textContent = "–";
  if (state?.phase !== "answering" && state?.phase !== "betting") return;
  lockAsked = false;
  if (state.paused) {
    const sec = Math.ceil((state.remaining_ms || 0) / 1000);
    $("clock").textContent = `⏸ 0:${String(sec).padStart(2, "0")}`;
    $("sLeft").textContent = sec;
    return;
  }
  const step = () => {
    const ms = remainingMs(state.phase_ends_at);
    const sec = Math.ceil(ms / 1000);
    $("clock").textContent = `0:${String(sec).padStart(2, "0")}`;
    $("sLeft").textContent = sec;
    if (ms <= 0 && !lockAsked) { lockAsked = true; callApi("host_lock", { code }); }
  };
  step();
  tick = setInterval(step, 250);
}

// טבלת "מי ענה מה": תשובה, הימור, תוצאה בשאלה הנוכחית ודירוג.
// לא יותר מקריאה אחת בשנייה, גם כשהרבה שחקנים עונים יחד.
let answersBusy = false, answersAgain = false;
async function loadAnswers() {
  if (answersBusy) { answersAgain = true; return; }
  answersBusy = true;
  try { await loadAnswersNow(); } finally {
    setTimeout(() => { answersBusy = false; if (answersAgain) { answersAgain = false; loadAnswers(); } }, 1000);
  }
}

async function loadAnswersNow() {
  if (!code || !state || state.status === "lobby") return;
  const r = await hostApi("host_answers", { code });
  if (!r.ok) return;
  answers = r;
  showStats();
  const q = r.question;
  const p = state.phase;
  const scored = state.status === "ended" || p === "reveal_truth" || p === "leaderboard";
  const ranges = state.ranges;
  const ansCell = (row) => {
    if (row.answer === null) return h("span", { class: "res none" }, "–");
    const text = q?.options?.[row.answer] ?? "?";
    if (q?.type === "knowledge") return h("span", { class: "res " + (row.answer === q.correct_option ? "ok" : "no") }, (row.answer === q.correct_option ? "✓ " : "✕ ") + text);
    return h("span", {}, text);
  };
  const betCell = (row) => row.bet === null ? h("span", { class: "res none" }, "–")
    : h("span", { class: `chip c${row.bet}` }, h("span", { class: "ltr" }, ranges?.[row.bet] ? rangeLabel(ranges[row.bet]) : String(row.bet + 1)));
  const resCell = (row) => !scored || row.right === null ? h("span", { class: "res none" }, "–")
    : row.bet === null ? h("span", { class: "res none" }, "לא הימר/ה")
    : row.right ? h("span", { class: "res ok" }, "✓ צדק/ה ", h("span", { class: "ltr" }, "+" + fmt(row.points)))
    : h("span", { class: "res no" }, "✕ לא צדק/ה");
  renderDist(r);
  const winners = r.rows.filter((x) => x.right).length;
  $("rankNote").textContent = scored && state.status !== "ended"
    ? `בשאלה ${state.index + 1}: ${winners} מתוך ${r.rows.length} צדקו בהימור.`
    : state.status === "ended" ? "הדירוג הסופי." : "התשובות מתעדכנות בזמן אמת. רק אתם רואים את הטבלה הזו.";
  $("rankBody").replaceChildren(...r.rows.map((row) => h("tr", {},
    h("td", { class: "num" }, String(row.rank ?? "–")),
    h("td", {}, h("span", { style: "display:inline-flex;gap:8px;align-items:center" }, avatarMini(row.nickname, row.av), row.nickname, moveBadge(row.rank, row.prev_rank))),
    h("td", {}, ansCell(row)),
    h("td", {}, betCell(row)),
    h("td", {}, resCell(row)),
    h("td", { class: "num" }, String(row.correct)),
    h("td", { class: "num", style: "color:var(--sun)" }, fmt(row.score)))));
  $("rankCard").classList.remove("hidden");
}

// התפלגות התשובות לשאלה המקורית: רק בקונסולה, מהרגע שמתחילים לענות.
function renderDist(r) {
  const q = r.question;
  const show = q && state.status === "live" && state.phase !== "question_ready";
  $("dist").classList.toggle("hidden", !show);
  if (!show) return;
  const counts = q.options.map(() => 0);
  r.rows.forEach((row) => { if (row.answer !== null && counts[row.answer] !== undefined) counts[row.answer]++; });
  const total = r.rows.length || 1;
  const colors = q.type === "knowledge" ? ["var(--mag)", "var(--sun)", "var(--teal)", "var(--orange)"] : ["var(--teal)", "var(--mag)"];
  const noAnswer = r.rows.filter((row) => row.answer === null).length;
  $("distRows").replaceChildren(
    ...q.options.map((label, i) => h("div", { class: "drow" },
      h("span", {}, (q.type === "knowledge" && i === q.correct_option ? "✓ " : "") + label),
      h("span", { class: "dbar" }, h("i", { style: `width:${Math.round((counts[i] / total) * 100)}%;background:${colors[i]}` })),
      h("b", { class: "ltr" }, String(counts[i])))),
    h("div", { class: "drow", style: "color:var(--lav)" }, h("span", {}, "לא ענו"),
      h("span", { class: "dbar" }, h("i", { style: `width:${Math.round((noAnswer / total) * 100)}%;background:var(--line)` })),
      h("b", { class: "ltr" }, String(noAnswer))));
}

// ---------- חומר לשיחה (AI) ----------
let talkFor = null;
async function loadTalk(force = false) {
  const key = `${code}:${state.index}`;
  if (!force && talkFor === key) return;
  talkFor = key;
  $("talk").classList.remove("hidden");
  $("talkLines").replaceChildren(h("p", { class: "muted" }, "מנסחים…"));
  $("talkAgain").disabled = true;
  const r = await hostApi("host_talking_points", { code });
  $("talkAgain").disabled = false;
  if (talkFor !== key) return;
  if (r.ok && r.lines) {
    $("talkLines").replaceChildren(...r.lines.map((l) => h("p", { class: "bubble" }, l)));
  } else {
    // בלי AI: המספרים בלבד.
    const s = state;
    const nums = [`האמת: ${s.truth}`, `צדקו בהימור: ${s.winners}`, s.bets ? `הימורים לפי טווח: ${s.bets.join(" · ")}` : ""].filter(Boolean);
    $("talkLines").replaceChildren(h("p", { class: "muted" }, r.error === "ai_not_configured" ? "ה-AI לא מוגדר עדיין (חסר GEMINI_API_KEY). המספרים בלבד:" : `חומר לשיחה לא זמין כרגע${r.detail ? ` (${r.detail})` : ""}. המספרים בלבד:`),
      ...nums.map((n) => h("p", { class: "bubble" }, n)));
  }
}
$("talkAgain").addEventListener("click", () => loadTalk(true));

// מזעור "חומר לשיחה": נשמר בדפדפן, כך שנשאר ממוזער גם בשאלות הבאות.
function setTalkMin(min) {
  $("talk").classList.toggle("min", min);
  $("talkMin").textContent = min ? "▾ הצג" : "▴ מזער";
  $("talkMin").setAttribute("aria-expanded", String(!min));
  $("talkAgain").classList.toggle("hidden", min);
  try { localStorage.setItem("mmk:talkMin", min ? "1" : ""); } catch {}
}
$("talkMin").addEventListener("click", () => setTalkMin(!$("talk").classList.contains("min")));
setTalkMin(!!localStorage.getItem("mmk:talkMin"));

function render() {
  const s = state;
  $("phase").textContent = s.status === "ended" ? "המשחק נגמר" : s.status === "lobby" ? "ממתינים לשחקנים" : "עכשיו: " + (PHASE_NAME[s.phase] || "");
  const gn = $("gname").textContent;
  $("liveTag").textContent = `${gn} · ${code}${s.demo && gn !== "Demo" ? " · Demo" : ""}`;
  if (s.status === "lobby") return;
  $("start").classList.add("hidden");
  $("lobbyInfo").classList.add("hidden");
  $("control").classList.remove("hidden");
  $("cerr").textContent = "";
  loadAnswers();

  if (s.status === "ended") {
    clearInterval(tick);
    $("qtitle").textContent = "המשחק נגמר";
    $("qtext").textContent = "הדירוג הסופי מוצג למטה ועל מסך הקהל.";
    $("reveal").textContent = "";
    $("clock").textContent = "";
    $("nextBtn").classList.add("hidden");
    $("nextWait").classList.add("hidden");
    $("steps").classList.add("hidden");
    $("awardsBtn").classList.remove("hidden");
    $("awardsBtn").textContent = s.show_awards ? "🏆 חזרה לפודיום" : "🏅 אלופים נוספים";
    $("awardsBtn").disabled = false;
    $("lockBtn").classList.add("hidden");
    $("skipBtn").classList.add("hidden");
    $("endBtn").classList.add("hidden");
    $("timeCtl").classList.add("hidden");
    $("talk").classList.add("hidden");
    $("dist").classList.add("hidden");
    return;
  }

  $("awardsBtn").classList.add("hidden");
  $("qtitle").textContent = `שאלה ${s.index + 1} מתוך ${s.total}`;
  $("qtext").textContent = s.question ? s.question.text : (answers?.index === s.index && answers.question ? answers.question.text + " (עוד לא מוצגת לקהל)" : "השאלה תוצג לקהל כשתלחצו על הכפתור.");
  const live = s.phase === "answering" || s.phase === "betting";
  if (s.phase === "reveal_truth" || s.phase === "leaderboard") loadTalk(); else $("talk").classList.add("hidden");
  const lastQ = s.index + 1 >= s.total;
  $("endBtn").classList.remove("hidden");
  $("skipBtn").classList.toggle("hidden", s.phase !== "reveal_truth");
  $("skipBtn").textContent = lastQ ? "סיים משחק בלי מובילים ←" : "דלג לשאלה הבאה ←";
  $("lockBtn").classList.toggle("hidden", !live);
  $("timeCtl").classList.toggle("hidden", !live);
  $("pauseBtn").textContent = s.paused ? "▶ המשך" : "⏸ השהה";
  const nx = NEXT[s.phase];
  $("steps").classList.remove("hidden");
  renderSteps(s.phase);
  $("nextBtn").classList.toggle("hidden", !nx);
  // בזמן שהטיימר רץ אין צעד הבא. מסבירים מה יקרה במקום כפתור ריק.
  $("nextWait").classList.toggle("hidden", !!nx);
  if (!nx) $("nextWait").textContent = live ? "⏳ הטיימר רץ. כשהזמן ייגמר (או כשתלחצו \"נעל עכשיו\") יופיע כאן הכפתור לצעד הבא." : "";
  if (nx) {
    $("nextBtn").textContent = (s.phase === "leaderboard" && s.index + 1 >= s.total ? "סיים משחק" : nx[1]) + " ←";
    $("nextBtn").dataset.to = nx[0];
    $("nextBtn").disabled = false;
  }
  let info = "";
  if (s.ranges) info = "טווחים: " + s.ranges.map((r) => "⁦" + rangeLabel(r) + "⁩").join(" · ");
  if (s.bets) info += ` | הימורים: ${s.bets.join(" · ")}`;
  if (s.phase === "reveal_truth" || s.phase === "leaderboard") info += ` | האמת: ${s.truth}, צדקו: ${s.winners}`;
  $("reveal").textContent = info;
  runClock();
  showStats();
}

// כפתור הצלילים של מסך הקהל
let soundOn = true;
function showSound(on) {
  soundOn = on !== false;
  $("soundBtn").textContent = soundOn ? "🔊 צלילים: פועלים" : "🔇 צלילים: כבויים";
  $("soundBtn").setAttribute("aria-pressed", String(soundOn));
}
$("soundBtn").addEventListener("click", async () => {
  const b = $("soundBtn");
  b.disabled = true;
  const r = await hostApi("host_sound", { code, on: !soundOn });
  b.disabled = false;
  if (r.ok) showSound(r.sound); else alertErr(r.error);
});

function setState(s) {
  syncClock(s.server_now);
  if (s.sound !== undefined) showSound(s.sound);
  if (state && s.index !== state.index) { counts.answered = 0; counts.bet_count = 0; }
  if (s.answered !== undefined) counts.answered = s.answered;
  if (s.bet_count !== undefined) counts.bet_count = s.bet_count;
  state = s;
  render();
}

// פותח משחק קיים בקונסולה (אחרי יצירה, מהרשימה, או אחרי רענון).
export async function openGame(gameCode, { quiet = false } = {}) {
  const r = await callApi("public_state", { code: gameCode });
  if (!r.ok) { if (!quiet) alertErr(r.error); localStorage.removeItem(SAVED); return false; }
  stopListen?.(); clearInterval(poller); clearInterval(tick);
  code = r.game.code;
  state = null; answers = null;
  counts = { count: r.count, answered: 0, bet_count: 0 };
  localStorage.setItem(SAVED, code);
  $("noGame").classList.add("hidden");
  $("live").classList.remove("hidden");
  $("control").classList.add("hidden");
  $("rankCard").classList.add("hidden");
  $("start").classList.remove("hidden");
  $("start").disabled = false;
  $("lobbyInfo").classList.remove("hidden");
  $("gname").textContent = r.game.name;
  $("gcode").textContent = code;
  $("liveTag").textContent = `${r.game.name} · ${code}`;
  $("openScreen").href = `screen.html?code=${code}`;
  showSound(r.state?.sound);
  $("count").textContent = r.count;
  $("avs").replaceChildren();
  renderLobby($("avs"), r.players, { pop: false, full: true });
  $("phase").textContent = "ממתינים לשחקנים";

  stopListen = listenToGame(code, (event, payload) => {
    if (event === "player_joined") {
      counts.count = payload.count;
      bump($("count"), payload.count);
      renderLobby($("avs"), [{ nickname: payload.nickname, av: payload.av ?? null }]);
      showStats();
    }
    if (event === "player_avatar") renderLobby($("avs"), [{ nickname: payload.nickname, av: payload.av }]);
    if (event === "game_started") counts.count = payload.count;
    if (event === "state") setState(payload);
    if (event === "counts") {
      if (payload.answered !== undefined) counts.answered = payload.answered;
      if (payload.bet_count !== undefined) counts.bet_count = payload.bet_count;
      showStats();
      loadAnswers();
    }
  }, undefined, { staff: true });

  // גיבוי לחיבור החי: בודקים את מצב המשחק כל כמה שניות.
  poller = startPolling(async () => {
    if (!code || state?.status === "ended") return;
    const p = await callApi("public_state", { code });
    if (!p.ok) return;
    counts.count = p.count;
    if (p.game.status === "lobby") { $("count").textContent = p.count; renderLobby($("avs"), p.players, { full: true }); return; }
    const s = p.state;
    if (state && s.status === state.status && s.phase === state.phase && s.index === state.index && s.paused === state.paused && s.phase_ends_at === state.phase_ends_at) {
      counts.answered = s.answered ?? counts.answered; counts.bet_count = s.bet_count ?? counts.bet_count; showStats(); return;
    }
    setState(s);
  });

  if (r.game.status !== "lobby") setState(r.state);
  return true;
}

function alertErr(code) { $("cerr").textContent = "✕ " + errorText(code); }

$("start").addEventListener("click", async () => {
  $("start").disabled = true;
  const r = await hostApi("host_start", { code });
  if (r.ok) setState(r.state);
  else { $("start").disabled = false; alertErr(r.error); }
});

$("nextBtn").addEventListener("click", async () => {
  $("nextBtn").disabled = true;
  const r = await hostApi("host_phase", { code, to: $("nextBtn").dataset.to });
  if (r.ok) setState(r.state);
  else { $("nextBtn").disabled = false; alertErr(r.error); }
});

// סיום המשחק בכל שלב, בשתי לחיצות לאישור.
$("awardsBtn").addEventListener("click", async () => {
  const b = $("awardsBtn");
  b.disabled = true;
  const r = await hostApi("host_show_awards", { code, show: !state?.show_awards });
  b.disabled = false;
  if (r.ok) setState(r.state); else alertErr(r.error);
});

$("endBtn").addEventListener("click", async () => {
  const b = $("endBtn");
  if (b.dataset.armed !== "1") {
    b.dataset.armed = "1"; b.textContent = "בטוח? לחצו שוב לסיום";
    setTimeout(() => { b.dataset.armed = ""; b.textContent = "■ סיים משחק"; }, 4000);
    return;
  }
  b.dataset.armed = ""; b.disabled = true;
  const r = await hostApi("host_end", { code });
  b.disabled = false; b.textContent = "■ סיים משחק";
  if (r.ok) setState(r.state); else alertErr(r.error);
});

$("skipBtn").addEventListener("click", async () => {
  $("skipBtn").disabled = true;
  const r = await hostApi("host_phase", { code, to: "next" });
  $("skipBtn").disabled = false;
  if (r.ok) setState(r.state); else alertErr(r.error);
});

async function timeAction(btn, action, data = {}) {
  btn.disabled = true;
  const r = await hostApi(action, { code, ...data });
  btn.disabled = false;
  if (r.ok) setState(r.state); else alertErr(r.error);
}
$("pauseBtn").addEventListener("click", () => timeAction($("pauseBtn"), state?.paused ? "host_resume" : "host_pause"));
$("plus5").addEventListener("click", () => timeAction($("plus5"), "host_add_time", { seconds: 5 }));
$("plus10").addEventListener("click", () => timeAction($("plus10"), "host_add_time", { seconds: 10 }));

$("lockBtn").addEventListener("click", async () => {
  $("lockBtn").disabled = true;
  await hostApi("host_lock", { code, force: true });
  $("lockBtn").disabled = false;
});

// ---------- הפעלה ----------

initBank(hostApi);
initGames(hostApi, async (gameCode) => { if (await openGame(gameCode)) go("live"); });
initDemo(hostApi, async (gameCode) => { if (await openGame(gameCode)) go("live"); });

(async () => {
  if (await accessToken()) showApp();
  else showLogin();
})();
