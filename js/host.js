import { callApi } from "./api.js?v=m4b";
import { listenToGame } from "./realtime.js?v=m4b";
import { avatar, bump, errorText } from "./ui.js?v=m4b";
import { syncClock, remainingMs, rangeLabel, h, moveBadge, fmt } from "./game-ui.js?v=m4b";

// זמני עד Milestone 5: משחק בדיקה בלי כניסת מנחה.
const $ = (id) => document.getElementById(id);
const SAVED = "mmk:host";
let code = null;
let state = null;
let counts = { count: 0, answered: 0, bet_count: 0 };
let tick = null;
let lockAsked = false;

const NEXT = {
  question_ready: ["answering", "הצג שאלה והתחל טיימר"],
  answering_ended: ["betting", "פתח הימור"],
  betting_ended: ["reveal_bets", "חשוף גרף"],
  reveal_bets: ["reveal_truth", "חשוף אמת"],
  reveal_truth: ["leaderboard", "הצג מובילים"],
  leaderboard: ["next", "שאלה הבאה"],
};
const PHASE_NAME = {
  question_ready: "מוכן לשאלה", answering: "עונים", answering_ended: "התשובות ננעלו",
  betting: "מהמרים", betting_ended: "ההימורים ננעלו", reveal_bets: "גרף ההימורים", reveal_truth: "האמת נחשפה", leaderboard: "מובילים",
};

function showStats() {
  $("sPlayers").textContent = counts.count;
  $("sAns").textContent = counts.answered;
  $("sBets").textContent = counts.bet_count;
  const p = state?.phase;
  const done = p === "betting" ? counts.bet_count : counts.answered;
  $("sLeft").textContent = p === "answering" || p === "betting" ? Math.max(0, counts.count - done) : "–";
  const low = (p === "answering_ended" || p === "answering") && counts.count > 0 && counts.answered < counts.count / 2;
  $("lowAlert").classList.toggle("hidden", !(low && p === "answering_ended"));
}

function runClock() {
  clearInterval(tick);
  $("clock").textContent = "";
  if (state?.phase !== "answering" && state?.phase !== "betting") return;
  lockAsked = false;
  const step = () => {
    const ms = remainingMs(state.phase_ends_at);
    $("clock").textContent = `0:${String(Math.ceil(ms / 1000)).padStart(2, "0")}`;
    if (ms <= 0 && !lockAsked) { lockAsked = true; callApi("host_lock", { code }); }
  };
  step();
  tick = setInterval(step, 250);
}

let rankedAt = null;
async function loadRanking() {
  const key = `${state.status}:${state.index}:${state.phase}`;
  if (rankedAt === key) return;
  rankedAt = key;
  const r = await callApi("host_ranking", { code });
  if (!r.ok) return;
  const body = $("rankBody");
  const res = (rd) => !rd ? h("span", { class: "res none" }, "–")
    : rd.bet === null ? h("span", { class: "res none" }, "לא הימר/ה")
    : rd.correct ? h("span", { class: "res ok" }, "✓ צדק/ה ", h("span", { class: "ltr" }, "+" + fmt(rd.points)))
    : h("span", { class: "res no" }, "✗ לא צדק/ה");
  const winners = r.ranking.filter((p) => p.round?.correct).length;
  $("rankNote").textContent = state.status === "ended" ? "" : `בשאלה ${state.index + 1}: ${winners} מתוך ${r.ranking.length} צדקו.`;
  body.replaceChildren(...r.ranking.map((p) => h("tr", {},
    h("td", { class: "num" }, String(p.rank ?? "–")),
    h("td", {}, h("span", { style: "display:inline-flex;gap:8px;align-items:center" }, p.nickname, moveBadge(p.rank, p.prev_rank))),
    h("td", {}, res(p.round)),
    h("td", { class: "num" }, String(p.correct)),
    h("td", { class: "num", style: "color:var(--sun)" }, fmt(p.score)))));
  $("rankCard").classList.remove("hidden");
}

function render() {
  const s = state;
  $("phase").textContent = s.status === "ended" ? "המשחק נגמר" : PHASE_NAME[s.phase] || "Lobby";
  if (s.status === "lobby") return;
  $("start").classList.add("hidden");
  $("lobbyInfo").classList.add("hidden");
  $("control").classList.remove("hidden");
  $("cerr").textContent = "";

  if (s.status === "ended" || s.phase === "reveal_truth" || s.phase === "leaderboard") loadRanking();
  if (s.status === "ended") {
    clearInterval(tick);
    $("qtitle").textContent = "המשחק נגמר";
    $("qtext").textContent = "הדירוג הסופי מוצג למטה ועל מסך הקהל.";
    $("reveal").textContent = "";
    $("clock").textContent = "";
    $("nextBtn").classList.add("hidden");
    $("lockBtn").classList.add("hidden");
    return;
  }

  $("qtitle").textContent = `שאלה ${s.index + 1} מתוך ${s.total}`;
  $("qtext").textContent = s.question ? s.question.text : "השאלה תוצג לקהל כשתלחצו על הכפתור.";
  const live = s.phase === "answering" || s.phase === "betting";
  $("lockBtn").classList.toggle("hidden", !live);
  const nx = NEXT[s.phase];
  $("nextBtn").classList.toggle("hidden", !nx);
  if (nx) {
    $("nextBtn").textContent = s.phase === "leaderboard" && s.index + 1 >= s.total ? "סיים משחק" : nx[1];
    $("nextBtn").dataset.to = nx[0];
    $("nextBtn").disabled = false;
  }
  let info = "";
  if (s.ranges) info = "טווחים: " + s.ranges.map((r) => "\u2066" + rangeLabel(r) + "\u2069").join(" · ");
  if (s.bets) info += ` | הימורים: ${s.bets.join(" · ")}`;
  if (s.phase === "reveal_truth") info += ` | האמת: ${s.truth}, צדקו: ${s.winners}`;
  $("reveal").textContent = info;
  runClock();
  showStats();
}

function setState(s) {
  syncClock(s.server_now);
  if (state && s.index !== state.index) { counts.answered = 0; counts.bet_count = 0; }
  if (s.answered !== undefined) counts.answered = s.answered;
  if (s.bet_count !== undefined) counts.bet_count = s.bet_count;
  state = s;
  render();
}

function openGame(name, gameCode) {
  code = gameCode;
  localStorage.setItem(SAVED, code);
  $("create").classList.add("hidden");
  $("live").classList.remove("hidden");
  $("live").classList.add("screen-in");
  $("gname").textContent = name;
  $("gcode").textContent = code;
  $("openScreen").href = `screen.html?code=${code}`;
  startPoll();

  listenToGame(code, (event, payload) => {
    if (event === "player_joined") {
      counts.count = payload.count;
      bump($("count"), payload.count);
      $("avs").appendChild(avatar(payload.nickname, { pop: true }));
      showStats();
    }
    if (event === "game_started") counts.count = payload.count;
    if (event === "state") setState(payload);
    if (event === "counts") {
      if (payload.answered !== undefined) counts.answered = payload.answered;
      if (payload.bet_count !== undefined) counts.bet_count = payload.bet_count;
      showStats();
    }
  });
}

// גיבוי לחיבור החי: בודקים את מצב המשחק כל כמה שניות.
let polling = false;
function startPoll() {
  if (polling) return;
  polling = true;
  setInterval(async () => {
    if (!code || document.hidden || state?.status === "ended") return;
    const r = await callApi("public_state", { code });
    if (!r.ok) return;
    counts.count = r.count;
    if (r.game.status === "lobby") { $("count").textContent = r.count; return; }
    const s = r.state;
    if (state && s.status === state.status && s.phase === state.phase && s.index === state.index) {
      counts.answered = s.answered ?? counts.answered; counts.bet_count = s.bet_count ?? counts.bet_count; showStats(); return;
    }
    setState(s);
  }, 4000);
}

$("new").addEventListener("click", async () => {
  $("err").textContent = "";
  $("new").disabled = true;
  const r = await callApi("host_create_test_game", { name: $("name").value });
  $("new").disabled = false;
  if (!r.ok) { $("err").textContent = "✕ " + errorText(r.error); return; }
  openGame(r.name, r.code);
});

$("start").addEventListener("click", async () => {
  $("start").disabled = true;
  const r = await callApi("host_start", { code });
  if (r.ok) setState(r.state);
  else { $("start").disabled = false; $("err").textContent = "✕ " + errorText(r.error); }
});

$("nextBtn").addEventListener("click", async () => {
  $("nextBtn").disabled = true;
  const r = await callApi("host_phase", { code, to: $("nextBtn").dataset.to });
  if (r.ok) setState(r.state);
  else { $("nextBtn").disabled = false; $("cerr").textContent = "✕ " + errorText(r.error); }
});

$("lockBtn").addEventListener("click", async () => {
  $("lockBtn").disabled = true;
  await callApi("host_lock", { code, force: true });
  $("lockBtn").disabled = false;
});

// רענון הדף באמצע משחק: חוזרים לאותו משחק.
(async () => {
  const saved = localStorage.getItem(SAVED);
  if (!saved) return;
  const r = await callApi("public_state", { code: saved });
  if (!r.ok || r.game.status === "ended") { localStorage.removeItem(SAVED); return; }
  counts.count = r.count;
  $("count").textContent = r.count;
  r.players.forEach((n) => $("avs").appendChild(avatar(n)));
  openGame(r.game.name, r.game.code);
  if (r.game.status !== "lobby") setState(r.state);
})();
