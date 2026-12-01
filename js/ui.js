// רכיבים משותפים לשלושת הדפים.
import { avatarSvg, avTile, avFrame } from "./avatars.js?v=m13";

const AVATAR_COLORS = ["#FF2E88", "#FFC531", "#12C9B5", "#FF7A2F", "#FFF4E2"];

function hash(s) {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h;
}

// דמות שחקן. av = מספר הדמות מהשרת (0–49, ומעל 49 אותה דמות במסגרת אחרת).
// בלי av (שחקן ממשחק ישן) מוצגת האות הראשונה של הכינוי.
export function avatar(nickname, { pop = false, av = null, ok = false } = {}) {
  const el = document.createElement("span");
  el.className = "av" + (pop ? " pop" : "") + (ok ? " ok" : "");
  el.title = nickname;
  if (Number.isInteger(av)) {
    el.classList.add("pic");
    el.style.background = avTile(av);
    el.style.borderColor = avFrame(av);
    el.innerHTML = avatarSvg(av);
    return el;
  }
  const color = AVATAR_COLORS[hash(nickname) % AVATAR_COLORS.length];
  el.style.background = color;
  el.style.color = color === "#FF2E88" ? "#1B0C45" : "#2A1463";
  el.textContent = [...nickname.trim()][0] || "?";
  return el;
}

// אריח מרובע עם הדמות (בלי שם). size בפיקסלים.
export function avatarTile(nickname, av, { size = null } = {}) {
  const el = document.createElement("div");
  el.className = "avt";
  el.title = nickname;
  if (size) el.style.width = size + "px";
  if (Number.isInteger(av)) {
    el.style.background = avTile(av);
    el.style.borderColor = avFrame(av);
    el.innerHTML = avatarSvg(av);
  } else {
    el.classList.add("txt");
    el.style.background = AVATAR_COLORS[hash(nickname) % AVATAR_COLORS.length];
    el.textContent = [...nickname.trim()][0] || "?";
  }
  return el;
}

// עיגול קטן לשורות טבלה ול-Leaderboard.
export function avatarMini(nickname, av) {
  const el = avatar(nickname, { av });
  el.classList.add("mini");
  return el;
}

// רשימת ההמתנה (Lobby): אריח + שם לכל שחקן. מעדכן במקום, כך שהחלפת דמות לא מקפיצה את כולם.
export function renderLobby(box, players, { pop = true, full = false } = {}) {
  const have = new Map([...box.children].map((el) => [el.dataset.nick, el]));
  for (const p of players) {
    const el = have.get(p.nickname);
    if (el) {
      if (el.dataset.av !== String(p.av ?? "")) el.replaceChild(avatarTile(p.nickname, p.av), el.firstChild);
      el.dataset.av = String(p.av ?? "");
      have.delete(p.nickname);
      continue;
    }
    const card = document.createElement("div");
    card.className = "lp" + (pop ? " pop" : "");
    card.dataset.nick = p.nickname;
    card.dataset.av = String(p.av ?? "");
    const nm = document.createElement("div");
    nm.className = "lp-name";
    nm.textContent = p.nickname;
    card.append(avatarTile(p.nickname, p.av), nm);
    box.appendChild(card);
  }
  // ברשימה מלאה (full): מי שכבר לא ברשימה יורד.
  if (full) for (const el of have.values()) el.remove();
}

// "מי צדק?": עיגולים חופפים עם ✓, ו-+N למי שלא נכנס.
export function winnersRow(list, total) {
  const row = document.createElement("div");
  row.className = "avs wins";
  list.forEach((p, i) => {
    const a = avatar(p.nickname, { av: p.av, ok: true });
    a.style.animationDelay = `${0.1 + i * 0.06}s`;
    a.classList.add("pop");
    row.appendChild(a);
  });
  if (total > list.length) {
    const more = document.createElement("span");
    more.className = "av more ltr";
    more.textContent = "+" + (total - list.length);
    row.appendChild(more);
  }
  return row;
}

// מונה שקופץ בכל שינוי.
export function bump(el, value) {
  el.textContent = value;
  el.classList.remove("bump");
  void el.offsetWidth;
  el.classList.add("bump");
}

const ERRORS = {
  network: "אין חיבור לאינטרנט. נסו שוב.",
  game_not_found: "לא מצאנו משחק עם הקוד הזה.",
  game_started: "המשחק כבר התחיל.",
  swap_used: "כבר החלפת דמות פעם אחת.",
  game_full: "המשחק מלא (50 שחקנים).",
  nickname_taken: "הכינוי כבר תפוס. בחרו כינוי אחר.",
  nickname_empty: "צריך לבחור כינוי.",
  nickname_too_long: "הכינוי ארוך מדי (עד 24 תווים).",
  time_up: "הזמן נגמר. התשובה לא נקלטה.",
  phase_closed: "השלב הזה כבר נסגר.",
  bad_option: "הבחירה לא תקינה.",
  bad_transition: "המשחק כבר עבר לשלב אחר. רעננו את הדף.",
  game_not_live: "המשחק לא פעיל כרגע.",
  auth_required: "צריך להיכנס מחדש.",
  not_host: "המשתמש הזה אינו המנחה של המשחק.",
  host_not_configured: "חסר HOST_USER_ID ב-Vercel. ראו את הוראות ההקמה.",
  invalid_login: "אימייל או סיסמה שגויים.",
  question_text_empty: "צריך לכתוב את השאלה.",
  question_type_bad: "בחרו סוג שאלה.",
  question_options_bad: "בשאלת ידע צריך 2 עד 4 אפשרויות.",
  question_correct_bad: "סמנו את התשובה הנכונה.",
  clear_failed: "המסד סירב למחוק את ההפעלות. נסו שוב, ואם זה חוזר, ספרו לי.",
  game_not_ended: "אפשר להציג את האלופים רק אחרי שהמשחק נגמר.",
  question_ranges_bad: "הטווחים צריכים לעלות ברצף, בלי רווחים ובלי חפיפה.",
  question_seconds_bad: "זמן בין 5 ל-60 שניות.",
  question_points_bad: "ניקוד בסיס בין 100 ל-5,000.",
  question_in_use: "השאלה משמשת במשחק פתוח, ואי אפשר למחוק אותה עכשיו.",
  question_not_found: "השאלה לא נמצאה. רעננו את הדף.",
  game_name_empty: "תנו שם למשחק.",
  game_questions_bad: "בחרו לפחות שאלה אחת מהמאגר.",
  game_not_draft: "אפשר לערוך רק משחק שמור בספרייה.",
  game_active: "המשחק פתוח עכשיו. אפשר למחוק אותו רק אחרי שהוא מסתיים.",
  too_early: "אפשר לבקש חומר לשיחה רק אחרי חשיפת האמת.",
  no_timer: "אין טיימר פעיל בשלב הזה.",
  ai_unavailable: "חומר לשיחה לא זמין כרגע. המספרים מוצגים למטה.",
  demo_count_bad: "בין 5 ל-10 שחקנים וירטואליים.",
};

export function errorText(code) {
  return ERRORS[code] || `משהו השתבש. נסו שוב. (${code || "unknown"})`;
}

export function codeFromUrl() {
  return (new URLSearchParams(location.search).get("code") || "").replace(/\D/g, "").slice(0, 6);
}
