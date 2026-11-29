import { callApi } from "./api.js";
import { listenToGame } from "./realtime.js";
import { avatar, bump, codeFromUrl } from "./ui.js";

const $ = (id) => document.getElementById(id);
const code = codeFromUrl();

function renderQr(url) {
  if (!window.qrcode) { $("qr").textContent = url; $("qr").style.lineHeight = "1.4"; return; }
  const qr = window.qrcode(0, "M");
  qr.addData(url);
  qr.make();
  $("qr").innerHTML = qr.createSvgTag({ cellSize: 8, margin: 0, scalable: true });
}

function showStarted(count) {
  $("lobby").classList.add("hidden");
  $("started").classList.remove("hidden");
  $("count2").textContent = count;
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
  r.players.forEach((n) => $("avs").appendChild(avatar(n)));
  renderQr(new URL(`index.html?code=${r.game.code}`, location.href).href);

  if (r.game.status === "lobby") $("lobby").classList.remove("hidden");
  else showStarted(r.count);

  listenToGame(code, (event, payload) => {
    if (event === "player_joined") {
      bump($("count"), payload.count);
      $("avs").appendChild(avatar(payload.nickname, { pop: true }));
    }
    if (event === "game_started") showStarted(payload.count);
  });
}

init();
