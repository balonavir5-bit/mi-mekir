import { callApi } from "./api.js";
import { listenToGame } from "./realtime.js";
import { bump, errorText, codeFromUrl } from "./ui.js";

const $ = (id) => document.getElementById(id);
const tokenKey = (code) => `mmk:${code}`;

function showWaiting(nickname, count, status) {
  $("join").classList.add("hidden");
  const w = $("wait");
  w.classList.remove("hidden");
  w.classList.add("screen-in");
  $("me").textContent = nickname;
  bump($("count"), count);
  if (status !== "lobby") $("waitText").textContent = "המשחק התחיל! השאלות יגיעו בקרוב.";
}

function listen(code) {
  listenToGame(code, (event, payload) => {
    if (event === "player_joined") bump($("count"), payload.count);
    if (event === "game_started") $("waitText").textContent = "המשחק התחיל! השאלות יגיעו בקרוב.";
  });
}

async function tryRejoin(code) {
  const token = localStorage.getItem(tokenKey(code));
  if (!token) return false;
  const r = await callApi("rejoin", { code, token });
  if (!r.ok) {
    if (r.error === "player_not_found" || r.error === "game_not_found") localStorage.removeItem(tokenKey(code));
    return false;
  }
  showWaiting(r.nickname, r.count, r.game.status);
  listen(code);
  return true;
}

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = $("code").value.replace(/\D/g, "");
  const nickname = $("nick").value.trim();
  $("err").textContent = "";
  $("code").classList.remove("err");
  $("nick").classList.remove("err");
  if (code.length !== 6) { $("code").classList.add("err"); $("err").textContent = "הקוד בן 6 ספרות."; return; }
  if (!nickname) { $("nick").classList.add("err"); $("err").textContent = errorText("nickname_empty"); return; }

  $("go").disabled = true;
  const r = await callApi("join", { code, nickname });
  $("go").disabled = false;
  if (!r.ok) {
    $(r.error?.startsWith("nickname") ? "nick" : "code").classList.add("err");
    $("err").textContent = "✕ " + errorText(r.error);
    return;
  }
  localStorage.setItem(tokenKey(code), r.token);
  showWaiting(r.nickname, r.count, r.game.status);
  listen(code);
});

const code = codeFromUrl();
if (code) {
  $("code").value = code;
  if (!(await tryRejoin(code))) $("nick").focus();
}
