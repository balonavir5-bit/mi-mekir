import { errorText } from "./ui.js?v=m5";
import { h, shape, rangeLabel } from "./game-ui.js?v=m5";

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
    id: editing || undefined, type, text: $("qtext_in").value,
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

async function save(e) {
  e.preventDefault();
  $("qerr").textContent = "";
  $("qok").textContent = "";
  const q = readForm();
  if (!q.text.trim()) { $("qerr").textContent = "✕ " + errorText("question_text_empty"); return; }
  if (q.type === "knowledge" && q.correct_option < 0) { $("qerr").textContent = "✕ " + errorText("question_correct_bad"); return; }
  $("saveQ").disabled = true;
  const r = await api("host_question_save", { question: q });
  $("saveQ").disabled = false;
  if (!r.ok) { $("qerr").textContent = "✕ " + errorText(r.error); return; }
  await loadQuestions();
  editing = r.question.id;
  renderList();
  $("qformTitle").textContent = "עריכת שאלה";
  $("delQ").classList.remove("hidden");
  $("qok").textContent = "✓ נשמר במאגר";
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
  optRows(); rangeRows();
}

export async function showBank() {
  await loadQuestions();
  const current = questions.find((q) => q.id === editing);
  if (editing && !current) edit(null);
  else if (!editing && !$("qtext_in").value) edit(null);
  else renderList();
}

// ---------- יצירת משחק ----------

function renderPick() {
  picked = picked.filter((id) => questions.some((q) => q.id === id));
  $("pickCount").textContent = picked.length;
  if (!questions.length) {
    $("pickList").replaceChildren(h("li", { class: "muted", style: "padding:10px" }, "אין עדיין שאלות. הוסיפו בלשונית \"מאגר שאלות\"."));
    return;
  }
  $("pickList").replaceChildren(...questions.map((q) => {
    const n = picked.indexOf(q.id);
    const b = h("button", { type: "button", "aria-pressed": String(n !== -1) },
      h("span", { class: "ord ltr" }, n === -1 ? "" : String(n + 1)), typeTag(q.type), h("span", { class: "qt" }, q.text));
    b.addEventListener("click", () => {
      picked = n === -1 ? [...picked, q.id] : picked.filter((id) => id !== q.id);
      renderPick();
    });
    return h("li", {}, b);
  }));
}

const STATUS = { lobby: "ממתין לשחקנים", live: "במשחק", ended: "הסתיים", draft: "טיוטה" };

async function loadGames() {
  const r = await api("host_games");
  if (!r.ok) return;
  if (!r.games.length) { $("glist").replaceChildren(h("li", { class: "muted" }, "עוד לא נוצרו משחקים.")); return; }
  $("glist").replaceChildren(...r.games.map((g) => {
    const open = h("button", { class: "btn sm " + (g.status === "ended" ? "ghost" : ""), type: "button" }, g.status === "ended" ? "צפה בתוצאות" : "פתח בקונסולה");
    open.addEventListener("click", () => openGameCb(g.code));
    return h("li", {},
      h("span", { style: "display:flex;gap:10px;align-items:center;flex-wrap:wrap" },
        h("b", {}, g.name), h("span", { class: "ltr muted" }, g.code), h("span", { class: "badge-st " + g.status }, STATUS[g.status] || g.status),
        h("span", { class: "muted" }, `${g.total} שאלות`)),
      open);
  }));
}

async function createGame(e) {
  e.preventDefault();
  $("gerr").textContent = "";
  const name = $("gname_in").value.trim();
  if (!name) { $("gerr").textContent = "✕ " + errorText("game_name_empty"); return; }
  if (!picked.length) { $("gerr").textContent = "✕ " + errorText("game_questions_bad"); return; }
  $("createGame").disabled = true;
  const r = await api("host_create_game", { name, question_ids: picked });
  $("createGame").disabled = false;
  if (!r.ok) { $("gerr").textContent = "✕ " + errorText(r.error); return; }
  picked = [];
  $("gname_in").value = "";
  openGameCb(r.code);
}

export function initGames(hostApi, onOpen) {
  api = hostApi;
  openGameCb = onOpen;
  $("gform").addEventListener("submit", createGame);
  $("clearPick").addEventListener("click", () => { picked = []; renderPick(); });
}

export async function showGames() {
  await loadQuestions();
  renderPick();
  loadGames();
}
