// רכיבים משותפים לשלושת הדפים.

const AVATAR_COLORS = ["#FF2E88", "#FFC531", "#12C9B5", "#FF7A2F", "#FFF4E2"];

function hash(s) {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h;
}

// אוואטר עגול עם האות הראשונה של הכינוי.
export function avatar(nickname, { pop = false } = {}) {
  const el = document.createElement("span");
  el.className = "av" + (pop ? " pop" : "");
  const color = AVATAR_COLORS[hash(nickname) % AVATAR_COLORS.length];
  el.style.background = color;
  el.style.color = color === "#FF2E88" ? "#1B0C45" : "#2A1463";
  el.textContent = [...nickname.trim()][0] || "?";
  el.title = nickname;
  return el;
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
