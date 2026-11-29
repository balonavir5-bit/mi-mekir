import { callApi } from "./api.js";
import { listenToGame } from "./realtime.js";
import { avatar, bump, errorText } from "./ui.js";

// Milestone 2: משחק בדיקה זמני, בלי כניסת מנחה. יוחלף ב-Milestone 5.
const $ = (id) => document.getElementById(id);
let code = null;

$("new").addEventListener("click", async () => {
  $("err").textContent = "";
  $("new").disabled = true;
  const r = await callApi("host_create_test_game", { name: $("name").value });
  $("new").disabled = false;
  if (!r.ok) { $("err").textContent = "✕ " + errorText(r.error); return; }
  code = r.code;
  $("create").classList.add("hidden");
  $("live").classList.remove("hidden");
  $("live").classList.add("screen-in");
  $("gname").textContent = r.name;
  $("gcode").textContent = r.code;
  $("openScreen").href = `screen.html?code=${r.code}`;

  listenToGame(code, (event, payload) => {
    if (event === "player_joined") {
      bump($("count"), payload.count);
      $("avs").appendChild(avatar(payload.nickname, { pop: true }));
    }
    if (event === "game_started") $("phase").textContent = "המשחק התחיל";
  });
});

$("start").addEventListener("click", async () => {
  $("start").disabled = true;
  const r = await callApi("host_start", { code });
  if (r.ok) { $("phase").textContent = "המשחק התחיל"; $("start").textContent = "הכניסה סגורה"; }
  else $("start").disabled = false;
});
