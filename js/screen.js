import { callApi } from "./api.js?v=m9";
import { listenToGame, startPolling } from "./realtime.js?v=m9";
import { renderLobby, winnersRow, avatarTile, bump, codeFromUrl } from "./ui.js?v=m9";
import { h, shape, rangeLabel, rangeWithUnit, betPrompt, betHint, questionBox, timerRing, stateRing, countUp, wait, syncClock, leaderboard, confetti, fmt } from "./game-ui.js?v=m9";

const $ = (id) => document.getElementById(id);
const code = codeFromUrl();
let state = null;
let counts = { count: 0, answered: 0, bet_count: 0 };
let ring = null;
let lastIndex = -1;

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

async function render() {
  const s = state;
  const box = $("round");
  if (ring) { ring.stop?.(); ring = null; }
  box.replaceChildren();
  box.classList.remove("screen-in"); void box.offsetWidth; box.classList.add("screen-in");

  if (s.status === "lobby") return;
  $("lobby").classList.add("hidden");
  $("started").classList.add("hidden");
  box.classList.remove("hidden");

  if (s.status === "ended") {
    // אלוף הערב: זרקורים, גביע, שם הזוכה וקונפטי. אחר כך הדירוג הסופי.
    setBg("truth");
    const top = s.top || [];
    const champs = top.filter((p) => p.rank === 1);
    if (!champs.length || !champs[0].score) {
      box.append(h("div", { style: "text-align:center;display:grid;gap:22px;justify-items:center;max-width:900px;margin:0 auto;width:100%" },
        h("h1", { class: "brand", style: "font-size:clamp(52px,8vw,100px);text-shadow:0 6px 0 var(--mag)" }, "המשחק נגמר!"),
        top.length ? leaderboard(top, { big: true }) : ""));
      return;
    }
    const names = champs.map((p) => p.nickname).join(" & ");
    const hero = h("div", { class: "champ" },
      h("div", { class: "trophy", "aria-hidden": "true" }, TROPHY()),
      h("p", { class: "champ-title" }, champs.length > 1 ? "אלופי הערב!" : "אלוף הערב!"),
      h("div", { style: "display:flex;gap:14px;justify-content:center" }, champs.slice(0, 3).map((p) => avatarTile(p.nickname, p.av, { size: 120 }))),
      h("p", { class: "champ-name" }, names),
      h("p", { class: "champ-score" }, h("span", { class: "ltr" }, fmt(champs[0].score)), " נקודות"));
    const rest = h("div", { class: "hidden", style: "width:100%;max-width:820px;margin:0 auto" }, leaderboard(top, { big: false }));
    box.append(hero, rest);
    confetti(140);
    await wait(3500);
    if (!box.contains(hero)) return;
    confetti(80);
    rest.classList.remove("hidden"); rest.classList.add("rise");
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
      questionBox(q),
      h("h1", { style: "font-size:clamp(32px,4.6vw,58px);text-align:center;line-height:1.2" }, betPrompt(q), live ? " תהמרו עכשיו!" : ""),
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
      h("h1", { class: "brand", style: "font-size:clamp(44px,6vw,80px)" }, "ארבעת המובילים"),
      leaderboard(s.top || [], { big: true })));
    return;
  }

  if (p === "reveal_bets" || p === "reveal_truth") {
    const truth = p === "reveal_truth";
    setBg(truth ? "truth" : "quiet");
    if (truth) {
      // סדר החשיפה: א. התשובה הנכונה בגדול. ב. כמה באמת ענו. ג. כמה שחקנים צדקו.
      const know = q.type === "knowledge";
      const cr = s.ranges[s.correct_range];
      const answer = h("div", { class: "hidden", style: "display:grid;gap:10px;justify-items:center" },
        h("p", { style: "font:800 clamp(22px,2.6vw,32px) Rubik;color:var(--sun)" }, "התשובה הנכונה"),
        know
          ? h("div", { class: "truth-answer" }, q.options[s.correct_option], " ✓")
          : h("div", { class: `chip c${s.correct_range} truth-range` }, shape(s.correct_range), rangeWithUnit(cr), " ✓"));
      const num = h("span", { class: "truth ltr", style: "font-size:clamp(80px,min(15vw,19vh),170px)" }, "0");
      const count = h("div", { class: "hidden", style: "display:grid;gap:4px;justify-items:center" },
        h("p", { style: "font:700 clamp(22px,2.6vw,32px) Rubik" }, know ? "כמה באמת ענו נכון?" : 'כמה באמת ענו "כן"?'),
        num,
        know ? h("div", { class: `chip c${s.correct_range}`, style: "font-size:clamp(18px,2vw,26px);padding:8px 20px" }, shape(s.correct_range), "הטווח הנכון: ", rangeWithUnit(cr)) : "");
      // "מי צדק?": המספר, ומתחתיו הדמויות של מי שצדק.
      const winners = h("div", { class: "hidden" },
        h("p", { style: "font:800 clamp(24px,3vw,38px) Rubik" },
          h("span", { class: "ltr", style: "color:var(--teal)" }, String(s.winners)), s.winners === 1 ? " שחקן צדק!" : " שחקנים צדקו!"),
        (s.winners_list || []).length ? winnersRow(s.winners_list, s.winners) : "");
      box.append(h("p", { style: "text-align:center;font:500 clamp(18px,2vw,24px) Heebo;color:var(--lav)" }, q.text),
        h("div", { style: "text-align:center;display:grid;gap:clamp(14px,3vh,30px);justify-items:center" }, answer, count, winners));
      await wait(700);
      answer.classList.remove("hidden"); answer.classList.add("rise");
      await wait(1100);
      count.classList.remove("hidden"); count.classList.add("rise");
      await wait(300);
      await countUp(num, s.truth);
      await wait(500);
      winners.classList.remove("hidden"); winners.classList.add("rise");
      return;
    }
    const max = Math.max(1, ...s.bets);
    const bars = h("div", { class: "bars" });
    s.bets.forEach((v, i) => bars.append(h("div", { class: `bar c${i}`, style: `--h:${Math.max(3, Math.round((v / max) * 85))}%;--d:${i * 0.12}s` }, h("b", { class: "ltr" }, String(v)))));
    const legend = h("div", { class: "legend" });
    s.ranges.forEach((r, i) => legend.append(h("span", {}, h("i", { class: `c${i}`, style: "background:none;display:inline-flex" }, shape(i)), h("span", { class: "ltr" }, rangeLabel(r)))));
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

  if (r.game.status === "lobby") $("lobby").classList.remove("hidden");
  else setState(r.state);

  startPolling(async () => {
    if (state?.status === "ended") return;
    const p = await callApi("public_state", { code });
    if (!p.ok) return;
    if (p.game.status === "lobby") {
      // גיבוי ל-Realtime: מצטרפים חדשים והחלפות דמות.
      counts.count = p.count;
      if ($("count").textContent !== String(p.count)) bump($("count"), p.count);
      renderLobby($("avs"), p.players, { full: true });
      return;
    }
    const s = p.state;
    counts.count = p.count;
    if (state && s.status === state.status && s.phase === state.phase && s.index === state.index && s.paused === state.paused && s.phase_ends_at === state.phase_ends_at) return;
    setState(s);
  });

  listenToGame(code, (event, payload) => {
    if (event === "player_joined") {
      counts.count = payload.count;
      bump($("count"), payload.count);
      renderLobby($("avs"), [{ nickname: payload.nickname, av: payload.av ?? null }]);
    }
    if (event === "player_avatar") renderLobby($("avs"), [{ nickname: payload.nickname, av: payload.av }]);
    if (event === "game_started") { counts.count = payload.count; $("lobby").classList.add("hidden"); }
    if (event === "state") setState(payload);
    if (event === "counts") {
      if (payload.answered !== undefined) { counts.answered = payload.answered; const el = $("ans"); if (el) bump(el, `${counts.answered}/${counts.count}`); }
      if (payload.bet_count !== undefined) { counts.bet_count = payload.bet_count; const el = $("bets"); if (el) bump(el, `${counts.bet_count}/${counts.count}`); }
    }
  });
}

init();
