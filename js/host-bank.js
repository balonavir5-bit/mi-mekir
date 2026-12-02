import { errorText, avatar } from "./ui.js?v=m15";
import { h, shape, rangeLabel } from "./game-ui.js?v=m15";

// מאגר שאלות ויצירת משחק. hostApi מגיע מהקונסולה (עם טוקן המנחה).
const $ = (id) => document.getElementById(id);
let api = null;
let questions = [];
let editing = null; // מזהה השאלה שבעריכה, או null לשאלה חדשה
let picked = [];    // מזהי השאלות שנבחרו למשחק, לפי הסדר
let openGameCb = null;

async function loadQuestions() {
  const r = await api("host_questions");
  if (!r.ok) return false;
  questions = r.questions;
  return true;
}

const typeTag = (t) => h("span", { class: "qtype " + t }, t === "knowledge" ? "ידע" : "כן/לא");

// ---------- רשימת המאגר ----------

function renderList() {
  $("bankCount").textContent = `(${questions.length})`;
  if (!questions.length) {
    $("qlist").replaceChildren(h("li", { class: "muted", style: "padding:10px" }, "המאגר ריק. התחילו ב\"+ שאלה חדשה\"."));
    return;
  }
  $("qlist").replaceChildren(...questions.map((q) => {
    const b = h("button", { type: "button", "aria-current": String(q.id === editing) }, typeTag(q.type), h("span", { class: "qt" }, q.text));
    b.addEventListener("click", () => edit(q));
    return h("li", {}, b);
  }));
}

// ---------- טופס עריכה ----------

const typeVal = () => document.querySelector('input[name="qtype"]:checked').value;
const rmodeVal = () => document.querySelector('input[name="rmode"]:checked').value;

function optRows(options = ["", ""], correct = 0) {
  const box = $("optRows");
  box.replaceChildren();
  const add = (val, i) => {
    const radio = h("input", { type: "radio", name: "correct", value: String(i), "aria-label": `אפשרות ${i + 1} נכונה` });
    radio.checked = i === correct;
    const field = h("input", { class: "field", maxlength: "80", placeholder: `אפשרות ${i + 1}` });
    field.value = val;
    const sh = h("span", { class: `chip c${i}`, style: "padding:6px 8px" }, shape(i));
    box.append(h("label", { class: "optrow" }, radio, field, sh));
  };
  for (let i = 0; i < 4; i++) add(options[i] || "", i);
}

// טווחים ידניים: המנחה קובע איפה מתחיל כל טווח. הראשון תמיד מ-0, האחרון פתוח.
function rangeRows(ranges) {
  const r = ranges || [{ min: 0, max: 5 }, { min: 6, max: 15 }, { min: 16, max: 25 }, { min: 26, max: null }];
  const box = $("rangeBox");
  box.replaceChildren();
  for (let i = 0; i < 4; i++) {
    const from = h("input", { class: "field ltr", type: "number", min: "0", max: "999", id: `rfrom${i}`, "aria-label": `טווח ${i + 1} מתחיל ב` });
    from.value = r[i].min;
    if (i === 0) from.disabled = true;
    const label = h("span", { class: "muted", id: `rlabel${i}` });
    box.append(h("div", { class: "rrow" }, h("span", { class: `chip c${i}`, style: "padding:6px 8px" }, shape(i)), from, label));
    from.addEventListener("input", updateRangeLabels);
  }
  updateRangeLabels();
}

function readRanges() {
  const starts = [0, 1, 2, 3].map((i) => Number($(`rfrom${i}`).value));
  return starts.map((min, i) => ({ min, max: i === 3 ? null : starts[i + 1] - 1 }));
}

function updateRangeLabels() {
  readRanges().forEach((r, i) => {
    const ok = r.max === null || r.max >= r.min;
    $(`rlabel${i}`).textContent = ok ? `מ-${r.min} ${r.max === null ? "ומעלה" : `עד ${r.max}`}` : "✕ חייב להיות גדול מהטווח הקודם";
    $(`rlabel${i}`).style.color = ok ? "" : "var(--err)";
  });
}

function syncType() {
  $("knowBox").classList.toggle("hidden", typeVal() !== "knowledge");
}
function syncRmode() {
  $("rangeBox").classList.toggle("hidden", rmodeVal() !== "manual");
}

function edit(q) {
  editing = q?.id || null;
  $("qformTitle").textContent = q ? "עריכת שאלה" : "שאלה חדשה";
  $("qerr").textContent = "";
  $("qok").textContent = "";
  document.querySelector(`input[name="qtype"][value="${q?.type || "yes_no"}"]`).checked = true;
  document.querySelector(`input[name="rmode"][value="${q?.bet_ranges ? "manual" : "auto"}"]`).checked = true;
  $("qtext_in").value = q?.text || "";
  $("bettext_in").value = q?.bet_text || "";
  optRows(q?.type === "knowledge" ? q.options : ["", ""], q?.correct_option ?? 0);
  rangeRows(q?.bet_ranges);
  $("ansSec").value = q?.answer_seconds ?? 15;
  $("betSec").value = q?.bet_seconds ?? 15;
  $("pts").value = q?.base_points ?? 1000;
  $("delQ").classList.toggle("hidden", !q);
  syncType(); syncRmode();
  renderList();
  $("qtext_in").focus();
}

function readForm() {
  const type = typeVal();
  const q = {
    id: editing || undefined, type, text: $("qtext_in").value, bet_text: $("bettext_in").value,
    answer_seconds: Number($("ansSec").value), bet_seconds: Number($("betSec").value), base_points: Number($("pts").value),
    bet_ranges: rmodeVal() === "manual" ? readRanges() : null,
  };
  if (type === "knowledge") {
    // אפשרויות ריקות לא נשמרות. התשובה הנכונה נספרת לפי מה שנשאר.
    const rows = [...$("optRows").querySelectorAll(".optrow")].map((row) => ({ text: row.querySelector(".field").value.trim(), right: row.querySelector("input[type=radio]").checked }));
    const kept = rows.filter((r) => r.text);
    q.options = kept.map((r) => r.text);
    q.correct_option = kept.findIndex((r) => r.right);
  }
  return q;
}

// ---------- עריכת שאלה בחלון, מתוך עורך המשחק ----------

let dialogCtx = null; // { onSaved, home, next }

export function openQuestionDialog(q, onSaved, context = "") {
  const form = $("qform");
  dialogCtx = { onSaved, context, home: form.parentNode, next: form.nextSibling };
  $("qdialogBody").append(form);
  $("closeQ").classList.remove("hidden");
  edit(q);
  $("delQ").classList.add("hidden");
  $("qformTitle").textContent = q ? "עריכת שאלה" : "שאלה חדשה למשחק";
  $("qdialog").showModal();
}

function closeDialog() {
  if (!dialogCtx) return;
  const { home, next } = dialogCtx;
  dialogCtx = null;
  $("qdialog").close();
  home.insertBefore($("qform"), next);
  $("closeQ").classList.add("hidden");
  edit(null);
}

async function save(e) {
  e.preventDefault();
  $("qerr").textContent = "";
  $("qok").textContent = "";
  const q = readForm();
  if (!q.text.trim()) { $("qerr").textContent = "✕ " + errorText("question_text_empty"); return; }
  if (q.type === "knowledge" && q.correct_option < 0) { $("qerr").textContent = "✕ " + errorText("question_correct_bad"); return; }
  $("saveQ").disabled = true;
  const r = await api("host_question_save", { question: q, context: dialogCtx?.context || "" });
  $("saveQ").disabled = false;
  if (!r.ok) { $("qerr").textContent = "✕ " + errorText(r.error); return; }
  await loadQuestions();
  if (dialogCtx) { const cb = dialogCtx.onSaved; closeDialog(); cb(r.question, r); return; }
  editing = r.question.id;
  renderList();
  $("qformTitle").textContent = "עריכת שאלה";
  $("delQ").classList.remove("hidden");
  $("qok").textContent = r.copied ? "✓ נשמרה כשאלה חדשה. השאלה המקורית נשארה במשחקים שמשתמשים בה." : "✓ נשמר במאגר";
}

async function del() {
  if (!editing) return;
  if ($("delQ").dataset.confirm !== "1") {
    $("delQ").dataset.confirm = "1";
    $("delQ").textContent = "בטוח? לחצו שוב למחיקה";
    setTimeout(() => { $("delQ").dataset.confirm = ""; $("delQ").textContent = "מחק שאלה"; }, 4000);
    return;
  }
  const r = await api("host_question_delete", { id: editing });
  $("delQ").dataset.confirm = "";
  $("delQ").textContent = "מחק שאלה";
  if (!r.ok) { $("qerr").textContent = "✕ " + errorText(r.error); return; }
  await loadQuestions();
  edit(null);
}

export function initBank(hostApi) {
  api = hostApi;
  document.querySelectorAll('input[name="qtype"]').forEach((i) => i.addEventListener("change", syncType));
  document.querySelectorAll('input[name="rmode"]').forEach((i) => i.addEventListener("change", syncRmode));
  $("qform").addEventListener("submit", save);
  $("newQ").addEventListener("click", () => edit(null));
  $("delQ").addEventListener("click", del);
  $("closeQ").addEventListener("click", closeDialog);
  $("qdialog").addEventListener("cancel", (e) => { e.preventDefault(); closeDialog(); });
  optRows(); rangeRows();
}

export async function showBank() {
  await loadQuestions();
  const current = questions.find((q) => q.id === editing);
  if (editing && !current) edit(null);
  else if (!editing && !$("qtext_in").value) edit(null);
  else renderList();
}

// ---------- ספריית המשחקים והפעלות ----------

let games = [];
let editingGame = null; // קוד המשחק השמור שבעריכה, או null למשחק חדש

// השאלות של המשחק שבעריכה: סדר, עריכה, הסרה.
function renderGameQs() {
  picked = picked.filter((id) => questions.some((q) => q.id === id));
  $("pickCount").textContent = picked.length;
  const box = $("gameQs");
  if (!picked.length) {
    box.replaceChildren(h("li", { class: "empty" }, "עדיין אין שאלות. הוסיפו שאלה חדשה או שאלה מהמאגר."));
  } else {
    box.replaceChildren(...picked.map((id, i) => {
      const q = questions.find((x) => x.id === id);
      const ic = (label, title, fn, disabled = false, cls = "") => {
        const b = h("button", { class: "ic " + cls, type: "button", title, "aria-label": title }, label);
        b.disabled = disabled;
        b.addEventListener("click", fn);
        return b;
      };
      const move = (d) => { const j = i + d; [picked[i], picked[j]] = [picked[j], picked[i]]; renderGameQs(); };
      return h("li", {},
        h("span", { class: "ord ltr" }, String(i + 1)), typeTag(q.type), h("span", { class: "qt", title: q.text }, q.text),
        ic("↑", "הזז למעלה", () => move(-1), i === 0),
        ic("↓", "הזז למטה", () => move(1), i === picked.length - 1),
        ic("✎", "ערוך שאלה", () => openQuestionDialog(q, (nq, r) => {
          // אם נשמר עותק, המשחק הזה עובר לעותק והמקור נשאר במשחקים האחרים.
          if (r.copied) picked[picked.indexOf(r.replaced_id)] = nq.id;
          renderGameQs();
          if (r.copied) $("gok").textContent = "✓ השאלה נשמרה כעותק במשחק הזה. המקור נשאר במשחקים האחרים. לחצו \"שמור בספרייה\".";
        }, editingGame || "")),
        ic("✕", "הסר מהמשחק", () => { picked.splice(i, 1); renderGameQs(); }, false, "del"));
    }));
  }
  renderPick();
}

// בחירה מהמאגר: חיפוש, וסינון לשאלות שכבר נשאלו במשחקים קודמים.
function usedIds() {
  const set = new Set();
  games.filter((g) => g.status !== "draft").forEach((g) => g.question_ids.forEach((id) => set.add(id)));
  return set;
}

function renderPick() {
  if ($("bankPicker").classList.contains("hidden")) return;
  const term = $("pickSearch").value.trim();
  const onlyUsed = document.querySelector('input[name="pfilter"]:checked').value === "used";
  const used = usedIds();
  const list = questions.filter((q) => !picked.includes(q.id) && (!onlyUsed || used.has(q.id)) && (!term || q.text.includes(term)));
  if (!list.length) {
    $("pickList").replaceChildren(h("li", { class: "muted", style: "padding:10px" },
      !questions.length ? "המאגר ריק. הוסיפו \"+ שאלה חדשה\"." : onlyUsed && !used.size ? "עוד לא נשאלו שאלות במשחקים קודמים." : "אין שאלות נוספות שמתאימות."));
    return;
  }
  $("pickList").replaceChildren(...list.map((q) => {
    const b = h("button", { type: "button" }, h("span", { class: "ord" }, "+"), typeTag(q.type), h("span", { class: "qt" }, q.text),
      used.has(q.id) ? h("span", { class: "used-tag" }, "נשאלה בעבר") : "");
    b.addEventListener("click", () => { picked.push(q.id); renderGameQs(); });
    return h("li", {}, b);
  }));
}

const STATUS = { lobby: "ממתין לשחקנים", live: "במשחק", ended: "הסתיים" };
const fmtDate = (iso) => new Date(iso).toLocaleString("he-IL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

function btn(label, cls, onClick) {
  const b = h("button", { class: "btn sm " + cls, type: "button" }, label);
  b.addEventListener("click", async () => { b.disabled = true; await onClick(b); b.disabled = false; });
  return b;
}

// מחיקה בשתי לחיצות, בלי חלון קופץ.
function confirmBtn(label, onConfirm) {
  return btn(label, "ghost", async (b) => {
    if (b.dataset.armed !== "1") {
      b.dataset.armed = "1"; b.textContent = "בטוח? לחצו שוב";
      setTimeout(() => { b.dataset.armed = ""; b.textContent = label; }, 4000);
      return;
    }
    await onConfirm();
  });
}

async function launch(code, errBox) {
  const r = await api("host_launch", { code });
  if (!r.ok) { $(errBox).textContent = "✕ " + errorText(r.error); return; }
  openGameCb(r.code);
}

function renderGames() {
  const lib = games.filter((g) => g.status === "draft");
  const runs = games.filter((g) => g.status !== "draft");
  $("libList").replaceChildren(...(lib.length ? lib.map((g) => h("li", {},
    h("span", { style: "display:flex;gap:10px;align-items:center;flex-wrap:wrap" }, h("b", {}, g.name), h("span", { class: "muted" }, `${g.total} שאלות`)),
    h("span", { style: "display:flex;gap:8px;flex-wrap:wrap" },
      btn("▶ הפעל עכשיו", "", () => launch(g.code, "gerr")),
      btn("ערוך", "ghost", () => editGame(g)),
      confirmBtn("מחק", async () => { const r = await api("host_game_delete", { code: g.code }); if (r.ok) loadGames(); })))) :
    [h("li", { class: "muted" }, "הספרייה ריקה. לחצו \"+ משחק חדש\", בחרו שאלות ושמרו.")]));

  $("glist").replaceChildren(...(runs.length ? runs.map((g) => h("li", {},
    h("span", { style: "display:flex;gap:10px;align-items:center;flex-wrap:wrap" },
      h("b", {}, g.name), h("span", { class: "ltr muted" }, g.code), h("span", { class: "badge-st " + g.status }, STATUS[g.status] || g.status),
      h("span", { class: "muted" }, `${g.total} שאלות · ${fmtDate(g.created_at)}`)),
    h("span", { style: "display:flex;gap:8px;flex-wrap:wrap" },
      btn(g.status === "ended" ? "צפה בתוצאות" : "פתח בקונסולה", g.status === "ended" ? "ghost" : "", () => openGameCb(g.code)),
      btn("הפעל שוב", "ghost", () => launch(g.code, "lerr")),
      btn("שמור בספרייה", "ghost", async () => { const r = await api("host_launch", { code: g.code, as: "draft" }); if (r.ok) loadGames(); else $("lerr").textContent = "✕ " + errorText(r.error); }),
      g.status === "ended" ? confirmBtn("מחק", async () => { const r = await api("host_game_delete", { code: g.code }); if (r.ok) loadGames(); }) : ""))) :
    [h("li", { class: "muted" }, "עוד לא הופעלו משחקים.")]));
}

async function loadGames() {
  const r = await api("host_games");
  if (!r.ok) return;
  games = r.games;
  renderGames();
}

function editGame(g) {
  editingGame = g?.code || null;
  picked = g ? [...g.question_ids] : [];
  $("gname_in").value = g?.name || "";
  $("gformTitle").textContent = g ? "עריכת משחק שמור" : "משחק חדש לספרייה";
  $("gerr").textContent = ""; $("gok").textContent = "";
  $("gform").classList.remove("hidden");
  $("bankPicker").classList.toggle("hidden", !!g?.question_ids?.length);
  $("addFromBank").setAttribute("aria-expanded", String(!$("bankPicker").classList.contains("hidden")));
  renderGameQs();
  $("gform").scrollIntoView({ behavior: "smooth", block: "start" });
  $("gname_in").focus({ preventScroll: true });
}

async function saveGame(andLaunch) {
  $("gerr").textContent = ""; $("gok").textContent = "";
  const name = $("gname_in").value.trim();
  if (!name) { $("gerr").textContent = "✕ " + errorText("game_name_empty"); return; }
  if (!picked.length) { $("gerr").textContent = "✕ " + errorText("game_questions_bad"); return; }
  const r = editingGame
    ? await api("host_game_update", { code: editingGame, name, question_ids: picked })
    : await api("host_create_game", { name, question_ids: picked, save: true });
  if (!r.ok) { $("gerr").textContent = "✕ " + errorText(r.error); return; }
  editingGame = r.code;
  $("gformTitle").textContent = "עריכת משחק שמור";
  $("gok").textContent = "✓ נשמר בספרייה";
  await loadGames();
  if (andLaunch) await launch(r.code, "gerr");
}

export function initGames(hostApi, onOpen) {
  api = hostApi;
  openGameCb = onOpen;
  $("gform").addEventListener("submit", (e) => { e.preventDefault(); saveGame(false); });
  $("saveLaunch").addEventListener("click", () => saveGame(true));
  $("newGame").addEventListener("click", () => editGame(null));
  $("cancelGame").addEventListener("click", () => { editingGame = null; $("gform").classList.add("hidden"); });
  $("clearPick").addEventListener("click", () => { picked = []; renderGameQs(); });
  $("addNewQ").addEventListener("click", () => openQuestionDialog(null, (q) => { picked.push(q.id); renderGameQs(); }));
  $("addFromBank").addEventListener("click", () => {
    const open = $("bankPicker").classList.toggle("hidden") === false;
    $("addFromBank").setAttribute("aria-expanded", String(open));
    renderPick();
    if (open) $("pickSearch").focus();
  });
  $("pickSearch").addEventListener("input", renderPick);
  document.querySelectorAll('input[name="pfilter"]').forEach((i) => i.addEventListener("change", renderPick));
  const clearBtn = $("clearHistory");
  clearBtn.addEventListener("click", async () => {
    if (clearBtn.dataset.armed !== "1") {
      clearBtn.dataset.armed = "1"; clearBtn.textContent = "בטוח? כל ההפעלות יימחקו. לחצו שוב";
      setTimeout(() => { clearBtn.dataset.armed = ""; clearBtn.textContent = "🗑 נקה היסטוריה"; }, 5000);
      return;
    }
    clearBtn.dataset.armed = ""; clearBtn.disabled = true;
    const r = await api("host_clear_history", { keep: localStorage.getItem("mmk:host") || "" });
    clearBtn.disabled = false; clearBtn.textContent = "🗑 נקה היסטוריה";
    $("lerr").style.color = r.ok ? "var(--teal)" : "";
    if (!r.ok) { $("lerr").textContent = "✕ " + errorText(r.error); return; }
    $("lerr").textContent = `✓ נמחקו ${r.deleted ?? 0} הפעלות.` + (r.kept ? ` ההפעלה ${r.kept} נשארה, כי היא עדיין פתוחה ופעילה בלשונית "משחק חי".` : "");
    setTimeout(() => { if ($("lerr").style.color) { $("lerr").textContent = ""; $("lerr").style.color = ""; } }, 8000);
    loadGames();
  });
}

export async function showGames() {
  await loadQuestions();
  await loadGames();
  if (!$("gform").classList.contains("hidden")) renderGameQs();
}

// ---------- Demo ----------

const DEMO_NAMES = ["דני", "מיכל", "יוסי", "רותם", "אבי", "שני", "עומר", "תמר", "גיל", "נועם"];

function demoAvatars() {
  const n = Number($("demoCount").value);
  $("demoCountVal").textContent = n;
  $("demoAvs").replaceChildren(...DEMO_NAMES.slice(0, n).map((x, i) => avatar(x + " 🤖", { av: (i * 7) % 50 })));
}

// הסבר קצר לכשל בבדיקה, כדי שיהיה ברור מה לתקן.
function aiWhy(r) {
  const d = r.detail ? ` (${r.detail})` : "";
  if (r.error === "ai_not_configured") return "חסר GEMINI_API_KEY ב-Vercel, או שלא נעשה Redeploy אחרי שהוספתם אותו.";
  if (r.error === "ai_rate_limited") return "חרגנו מהמכסה החינמית לדקה. חכו דקה ונסו שוב" + d;
  if (r.error === "ai_rejected") return "המודל ענה, אבל התשובה נפסלה בבדיקה: " + ((r.raw || []).join(" | ") || "פחות משתי שורות תקינות");
  if (/HTTP 40[03]/.test(r.detail || "")) return "המפתח לא התקבל. בדקו שהעתקתם אותו במלואו" + d;
  return "לא התקבלה תשובה מהמודל" + d;
}

export function initDemo(hostApi, onOpen) {
  $("demoCount").addEventListener("input", demoAvatars);
  $("runDemo").addEventListener("click", async () => {
    $("derr").textContent = "";
    $("runDemo").disabled = true;
    const r = await hostApi("host_demo", { source: $("demoSource").value, count: Number($("demoCount").value) });
    $("runDemo").disabled = false;
    if (!r.ok) { $("derr").textContent = "✕ " + errorText(r.error); return; }
    onOpen(r.code);
  });
  $("seedBtn").addEventListener("click", async () => {
    $("seedBtn").disabled = true;
    const r = await hostApi("host_seed_samples");
    $("seedBtn").disabled = false;
    $("seedOk").textContent = r.ok ? (r.added ? `✓ נוספו ${r.added} שאלות למאגר` : "✓ כל שאלות הדוגמה כבר במאגר") : "✕ " + errorText(r.error);
    if (r.ok) showDemo();
  });
  demoAvatars();
  $("aiTestBtn").addEventListener("click", async () => {
    $("aiTestBtn").disabled = true;
    $("aiResults").replaceChildren();
    let pass = 0;
    for (let i = 0; i < 10; i++) {
      $("aiScore").textContent = `${i}/10…`;
      const r = await hostApi("host_ai_test", { i });
      if (!r.ok) { $("aiResults").append(h("li", { class: "fail" }, "✕ " + errorText(r.error))); break; }
      if (r.pass) pass++;
      $("aiResults").append(h("li", { class: r.pass ? "pass" : "fail" },
        (r.pass ? "✓ " : "✕ ") + r.question, h("br"),
        h("span", { class: "muted" }, r.pass ? r.lines.join(" | ") : aiWhy(r))));
      if (r.error === "ai_not_configured") break;
      await new Promise((res) => setTimeout(res, 1500)); // לא להציף את המכסה החינמית
    }
    $("aiScore").textContent = `${pass}/10 ${pass >= 8 ? "✓ עבר" : "✕ מתחת ליעד"}`;
    $("aiTestBtn").disabled = false;
  });
}

export async function showDemo() {
  await loadQuestions();
  const r = await api("host_games");
  const lib = r.ok ? r.games.filter((g) => g.status === "draft") : [];
  const sel = $("demoSource");
  const keep = sel.value;
  sel.replaceChildren(
    h("option", { value: "bank" }, `השאלות האחרונות במאגר (${Math.min(15, questions.length)} שאלות)`),
    ...lib.map((g) => h("option", { value: g.code }, `${g.name} (${g.total} שאלות)`)));
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
}
