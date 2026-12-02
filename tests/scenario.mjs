// משחק שלם עם 6 שחקנים מדומים: הצטרפות, 3 שאלות, השהיה, ניתוק וחזרה, ניקוד, פודיום ואלופים נוספים.
// רץ גם על השרת המדומה (run-local.mjs) וגם על השרת האמיתי (run-live.mjs).
//
// env.call(action, data, { host })  קריאה לפונקציה. host: true = עם כניסת מנחה.
// env.lock(code)                     נעילת השלב הנוכחי כאילו הזמן נגמר.
// env.local                          true רק בשרת המדומה. בדיקות שצריכות "להזיז את השעון" רצות רק שם.
// env.expire(code)                   (מדומה בלבד) מזיז את סוף הטיימר לעבר.

import { part } from "./runner.mjs";

export const PREFIX = "🧪 בדיקה אוטומטית: ";
const NICKS = ["סבא", "סבתא 👵", "דנה", "יואב", "נועה", "איתי"];
const YES = 0, NO = 1;

export async function fullGame(t, env) {
  const host = { host: true };
  const ctx = { qids: [], code: null, players: [], earned: NICKS.map(() => 0), corrects: NICKS.map(() => 0) };
  const P = (i) => ctx.players[i];
  const answer = (i, option) => env.call("submit_answer", { code: ctx.code, token: P(i).token, option });
  const bet = (i, option) => env.call("submit_bet", { code: ctx.code, token: P(i).token, option });
  const phase = (to) => env.call("host_phase", { code: ctx.code, to }, host);
  const state = async () => (await env.call("public_state", { code: ctx.code })).state;

  // אחרי חשיפת האמת: בודקים את התוצאה של כל שחקן ומוסיפים לסכום שאנחנו מחשבים בעצמנו.
  async function checkResults(winners, label) {
    for (let i = 0; i < NICKS.length; i++) {
      const r = await env.call("my_result", { code: ctx.code, token: P(i).token });
      const shouldWin = winners.includes(i);
      t.eq(r.round?.correct, shouldWin, `${label}: ${NICKS[i]} ${shouldWin ? "צדק" : "לא צדק"}`);
      if (shouldWin) {
        const okPoints = r.round.base === 1000 && [100, 200, 300, 400, 500].includes(r.round.bonus) && r.round.points === r.round.base + r.round.bonus;
        t.ok(okPoints, `${label}: ${NICKS[i]} קיבל 1000 + בונוס מהירות`, r.round);
        if (env.local) t.eq(r.round.bonus, 500, `${label}: ${NICKS[i]} הימר מהר וקיבל בונוס מלא (500)`);
        ctx.corrects[i]++;
      } else {
        t.eq(r.round?.points, 0, `${label}: ${NICKS[i]} קיבל 0 נקודות`);
      }
      ctx.earned[i] += r.round?.points || 0;
      t.eq(r.total, ctx.earned[i], `${label}: הניקוד הכולל של ${NICKS[i]} = סכום הסבבים`);
    }
  }

  await part(t, "הכנה: 3 שאלות ומשחק", async () => {
    const qs = [
      { text: PREFIX + "יש לך רק שם פרטי אחד?", type: "yes_no", bet_text: "לכמה מכם יש רק שם אחד?", answer_seconds: 20, bet_seconds: 20 },
      { text: PREFIX + "כמה רגליים יש לעכביש?", type: "knowledge", options: ["6", "8", "10", "12"], correct_option: 1, answer_seconds: 20, bet_seconds: 20 },
      // טווחים ידניים גבוהים מדי ל-6 שחקנים: המשחק צריך לעבור לטווחים אוטומטיים.
      { text: PREFIX + "שתית קפה הבוקר?", type: "yes_no", answer_seconds: 20, bet_seconds: 20,
        bet_ranges: [{ min: 0, max: 9 }, { min: 10, max: 19 }, { min: 20, max: 29 }, { min: 30, max: null }] },
    ];
    for (const q of qs) {
      const r = await env.call("host_question_save", { question: q }, host);
      t.ok(r.ok && r.question?.id, `שאלה נשמרה: ${q.text.replace(PREFIX, "")}`, r);
      ctx.qids.push(r.question.id);
    }
    const g = await env.call("host_create_game", { name: PREFIX + "משחק מלא", question_ids: ctx.qids }, host);
    t.ok(g.ok && /^\d{6}$/.test(g.code), "משחק נוצר עם קוד בן 6 ספרות", g);
    t.eq(g.status, "lobby", "המשחק פתוח להצטרפות");
    ctx.code = g.code;
    env.created?.push({ code: g.code, qids: ctx.qids });
    const s = await env.call("public_state", { code: ctx.code });
    t.eq([s.ok, s.count, s.state.status], [true, 0, "lobby"], "מסך הקהל רואה משחק ריק בהמתנה");
  });
  if (!ctx.code) return;

  await part(t, "הצטרפות שחקנים", async () => {
    const early = await env.call("submit_answer", { code: ctx.code, token: "x", option: 0 });
    t.eq(early.error, "phase_closed", "אי אפשר לענות לפני שהמשחק התחיל");
    for (const nick of NICKS) {
      const r = await env.call("join", { code: ctx.code, nickname: nick });
      t.ok(r.ok && r.token && r.nickname === nick, `${nick} הצטרף`, r);
      ctx.players.push(r);
    }
    t.eq((await env.call("join", { code: ctx.code, nickname: "דנה" })).error, "nickname_taken", "כינוי תפוס נדחה");
    t.eq((await env.call("join", { code: ctx.code, nickname: "   " })).error, "nickname_empty", "כינוי ריק נדחה");
    t.eq((await env.call("join", { code: ctx.code, nickname: "א".repeat(25) })).error, "nickname_too_long", "כינוי ארוך מ-24 תווים נדחה");
    t.eq((await env.call("join", { code: "111", nickname: "מישהו" })).error, "game_not_found", "קוד לא תקין נדחה");
    const avs = ctx.players.map((p) => p.av % 50);
    t.eq(new Set(avs).size, NICKS.length, "לכל שחקן דמות אחרת");
    const s = await env.call("public_state", { code: ctx.code });
    t.eq(s.count, NICKS.length, "מסך הקהל מראה 6 שחקנים");
    t.eq(s.players.map((p) => p.nickname), NICKS, "הכינויים מופיעים לפי סדר ההצטרפות");
  });

  await part(t, "החלפת דמות וחזרה לדמות המקורית", async () => {
    const orig = P(0).av;
    const r = await env.call("swap_avatar", { code: ctx.code, token: P(0).token });
    t.ok(r.ok && r.av !== orig && r.original === false, "לחיצה ראשונה: דמות חדשה", r);
    const back = await env.call("swap_avatar", { code: ctx.code, token: P(0).token });
    t.eq([back.av, back.original], [orig, true], "לחיצה נוספת: חזרה לדמות המקורית");
    const again = await env.call("swap_avatar", { code: ctx.code, token: P(0).token });
    t.eq([again.av, again.original], [r.av, false], "לחיצה שלישית: שוב הדמות החדשה (אין הגרלה נוספת)");
    const re = await env.call("rejoin", { code: ctx.code, token: P(0).token });
    t.eq([re.nickname, re.av, re.swapped, re.original], [NICKS[0], r.av, true, false], "אחרי רענון: אותו כינוי ואותה דמות");
    const s = await env.call("public_state", { code: ctx.code });
    const others = s.players.filter((p) => p.nickname !== NICKS[0]).map((p) => p.av % 50);
    t.ok(!others.includes(orig % 50) && !others.includes(r.av % 50), "אף שחקן אחר לא מחזיק את אחת משתי הדמויות של סבא", { orig, nu: r.av, others });
    P(0).av = r.av;
    t.eq((await env.call("rejoin", { code: ctx.code, token: "לא-קיים" })).error, "player_not_found", "טוקן מזויף לא נכנס");
  });

  await part(t, "התחלת משחק", async () => {
    const r = await env.call("host_start", { code: ctx.code }, host);
    t.eq([r.ok, r.state?.status, r.state?.phase], [true, "live", "question_ready"], "המשחק התחיל ומחכה לשאלה הראשונה");
    t.eq((await env.call("join", { code: ctx.code, nickname: "מאחר" })).error, "game_started", "אי אפשר להצטרף אחרי ההתחלה");
    t.eq((await env.call("swap_avatar", { code: ctx.code, token: P(1).token })).error, "game_started", "אי אפשר להחליף דמות אחרי ההתחלה");
    t.eq((await phase("betting")).error, "bad_transition", "אי אפשר לדלג ישר להימור");
  });

  await part(t, "שאלה 1: כן/לא עם ניסוח הימור", async () => {
    const r = await phase("answering");
    t.eq(r.state?.phase, "answering", "השאלה מוצגת והטיימר רץ");
    t.eq(r.state?.question?.bet_text, "לכמה מכם יש רק שם אחד?", "ניסוח ההימור נשלח למסכים");
    t.eq(r.state?.question?.options, ["כן", "לא"], "התשובות הן כן / לא");
    t.ok(r.state.duration === 20, "הטיימר 20 שניות", r.state.duration);

    // 4 עונים "כן", אחד "לא", ואיתי לא עונה
    for (const i of [0, 1, 2, 3]) t.ok((await answer(i, YES)).ok, `${NICKS[i]} ענה כן`);
    t.ok((await answer(4, NO)).ok, `${NICKS[4]} ענה לא`);
    const again = await answer(0, NO);
    t.eq([again.already, again.option], [true, YES], "לחיצה שנייה לא משנה את התשובה (נעול)");
    t.eq((await answer(5, 2)).error, "bad_option", "תשובה שלא קיימת נדחית");
    t.eq((await env.call("submit_answer", { code: ctx.code, token: "מזויף", option: 0 })).error, "player_not_found", "שחקן לא קיים לא יכול לענות");
    t.eq((await env.call("host_lock", { code: ctx.code })).too_early, true, "נעילה בלי מנחה לפני סוף הזמן לא עובדת");
    const s = await state();
    t.eq(s.answered, 5, "המונה מראה 5 שענו");
    t.ok(s.truth === undefined && s.bets === undefined, "לפני החשיפה לא נשלח כמה ענו כן", s);

    if (env.local) {
      env.expire(ctx.code);
      t.eq((await answer(5, YES)).error, "time_up", "תשובה אחרי שהזמן נגמר לא נקלטת");
    }
    await env.lock(ctx.code);
    t.eq((await state()).phase, "answering_ended", "התשובות ננעלו");
    t.eq((await answer(5, YES)).error, "phase_closed", "אחרי הנעילה אי אפשר לענות");

    const b = await phase("betting");
    t.eq(b.state?.phase, "betting", "ההימור נפתח");
    t.eq(b.state?.ranges, [{ min: 0, max: 1 }, { min: 2, max: 3 }, { min: 4, max: 5 }, { min: 6, max: 6 }], "4 טווחים ל-6 שחקנים: 0–1, 2–3, 4–5, 6");
    t.eq(b.state?.players_n, 6, "הטווחים מחושבים לפי 6 שחקנים");
    t.eq(b.state?.question?.bet_text, "לכמה מכם יש רק שם אחד?", "ניסוח ההימור מופיע במסך ההימור");

    // האמת היא 4, כלומר הטווח 4–5 (מספר 2)
    for (const [i, o] of [[0, 2], [1, 2], [2, 1], [3, 0], [4, 3]]) t.ok((await bet(i, o)).ok, `${NICKS[i]} הימר`);
    t.eq((await bet(5, 4)).error, "bad_option", "הימור על טווח שלא קיים נדחה");
    t.eq((await state()).bet_count, 5, "המונה מראה 5 שהימרו");
    await env.lock(ctx.code);

    const rb = await phase("reveal_bets");
    t.eq(rb.state?.bets, [1, 1, 2, 1], "גרף ההימורים: 1, 1, 2, 1");
    t.ok(rb.state?.truth === undefined, "בחשיפת הגרף האמת עוד לא נחשפה", rb.state);
    const rt = await phase("reveal_truth");
    t.eq([rt.state?.truth, rt.state?.correct_range, rt.state?.winners], [4, 2, 2], "האמת: 4 ענו כן, הטווח 4–5, 2 צדקו");
    t.eq(rt.state?.winners_list?.map((w) => w.nickname).sort(), [NICKS[0], NICKS[1]].sort(), "הזוכים: סבא וסבתא");
    await checkResults([0, 1], "שאלה 1");

    const lb = await phase("leaderboard");
    t.eq(lb.state?.phase, "leaderboard", "טבלת המובילים מוצגת");
    t.eq(lb.state?.top?.length, 4, "מוצגים 4 מובילים");
    t.eq(lb.state?.top?.slice(0, 2).map((x) => x.nickname).sort(), [NICKS[0], NICKS[1]].sort(), "סבא וסבתא בראש הטבלה");
  });

  await part(t, "שאלה 2: שאלת ידע, השהיה, הוספת זמן וחזרה אחרי ניתוק", async () => {
    const n = await phase("next");
    t.eq([n.state?.index, n.state?.phase], [1, "question_ready"], "עברנו לשאלה 2");
    const r = await phase("answering");
    t.eq(r.state?.question?.options, ["6", "8", "10", "12"], "4 תשובות מוצגות");
    t.ok(r.state?.correct_option === undefined, "התשובה הנכונה לא נשלחת לפני החשיפה", r.state);

    t.ok((await answer(0, 1)).ok, "סבא ענה 8 (נכון)");
    const back = await env.call("rejoin", { code: ctx.code, token: P(0).token });
    t.eq([back.state?.phase, back.state?.index, back.mine?.answer], ["answering", 1, 1], "סבא רענן את הטלפון וחזר לאותה שאלה עם התשובה שלו");

    const p = await env.call("host_pause", { code: ctx.code }, host);
    t.eq(p.state?.paused, true, "הטיימר הושהה");
    t.ok(p.state?.remaining_ms > 0 && p.state?.remaining_ms <= 20000, "נשמר הזמן שנשאר", p.state);
    if (env.local) {
      env.expire(ctx.code);
      t.ok((await answer(1, 0)).ok, "בזמן השהיה אפשר לענות גם אחרי שהזמן המקורי עבר");
      t.eq((await env.call("host_lock", { code: ctx.code })).paused, true, "בזמן השהיה השלב לא ננעל לבד");
    } else {
      t.ok((await answer(1, 0)).ok, "בזמן השהיה אפשר לענות");
    }
    const plus = await env.call("host_add_time", { code: ctx.code, seconds: 5 }, host);
    t.eq(plus.state?.remaining_ms, p.state.remaining_ms + 5000, "+5 שניות בזמן השהיה מוסיף בדיוק 5 שניות");
    const res = await env.call("host_resume", { code: ctx.code }, host);
    t.eq(res.state?.paused, false, "הטיימר ממשיך");
    const left = Date.parse(res.state.phase_ends_at) - Date.parse(res.state.server_now);
    t.ok(Math.abs(left - plus.state.remaining_ms) < 3000, "אחרי ההמשך הטיימר ממשיך מאיפה שעצר", { left, expected: plus.state.remaining_ms });
    const plus10 = await env.call("host_add_time", { code: ctx.code, seconds: 10 }, host);
    const added = Date.parse(plus10.state.phase_ends_at) - Date.parse(res.state.phase_ends_at);
    t.eq(added, 10000, "+10 שניות בזמן ריצה מוסיף 10 שניות");

    t.ok((await answer(2, 1)).ok, "דנה ענתה 8 (נכון)");
    t.ok((await answer(3, 2)).ok, "יואב ענה 10");
    t.ok((await answer(4, 1)).ok, "נועה ענתה 8 (נכון)");
    // איתי "מנותק" ולא עונה
    await env.lock(ctx.code);
    const b = await phase("betting");
    t.eq(b.state?.ranges, [{ min: 0, max: 1 }, { min: 2, max: 3 }, { min: 4, max: 5 }, { min: 6, max: 6 }], "אותם טווחים ל-6 שחקנים");
    t.eq(b.state?.question?.bet_text, null, "בלי ניסוח הימור: המסך מציג את הכותרת הרגילה");
    // איתי חוזר לרשת בזמן ההימור
    const iti = await env.call("rejoin", { code: ctx.code, token: P(5).token });
    t.eq([iti.state?.phase, iti.mine?.answer, iti.mine?.bet], ["betting", null, null], "איתי חזר אחרי ניתוק ישר לשלב ההימור");
    // האמת היא 3 (סבא, דנה, נועה), כלומר הטווח 2–3 (מספר 1)
    for (const [i, o] of [[0, 1], [1, 1], [2, 1], [3, 2], [4, 0], [5, 1]]) t.ok((await bet(i, o)).ok, `${NICKS[i]} הימר`);
    await env.lock(ctx.code);
    await phase("reveal_bets");
    const rt = await phase("reveal_truth");
    t.eq([rt.state?.truth, rt.state?.correct_range, rt.state?.winners, rt.state?.correct_option], [3, 1, 4, 1], "האמת: 3 ענו נכון, הטווח 2–3, 4 צדקו, התשובה הנכונה 8");
    await checkResults([0, 1, 2, 5], "שאלה 2");
  });

  await part(t, "שאלה 3: טווחים ידניים גבוהים מדי, ואז סוף המשחק", async () => {
    await phase("leaderboard");
    await phase("next");
    await phase("answering");
    for (const i of [0, 1, 2, 3, 4]) await answer(i, YES);
    await env.lock(ctx.code);
    const b = await phase("betting");
    t.eq(b.state?.ranges, [{ min: 0, max: 1 }, { min: 2, max: 3 }, { min: 4, max: 5 }, { min: 6, max: 6 }], "הטווחים הידניים (עד 30+) הוחלפו בטווחים אוטומטיים ל-6 שחקנים");
    t.ok((await bet(3, 2)).ok, "רק יואב הימר");
    await env.lock(ctx.code);
    await phase("reveal_bets");
    const rt = await phase("reveal_truth");
    t.eq([rt.state?.truth, rt.state?.winners], [5, 1], "האמת: 5 ענו כן, יואב לבד צדק");
    await checkResults([3], "שאלה 3");

    // מדלגים על המובילים ישר לסוף
    const end = await phase("next");
    t.eq(end.state?.status, "ended", "אחרי השאלה האחרונה המשחק נגמר");
  });

  await part(t, "פודיום ואלופים נוספים", async () => {
    const s = await state();
    t.eq(s.status, "ended", "מסך הקהל רואה שהמשחק נגמר");
    t.eq(s.show_awards, false, "'אלופים נוספים' לא מוצגים עד שהמנחה לוחץ");
    const top = s.top || [];
    t.eq(top.length, 4, "בפודיום יש 4 מקומות");
    const scores = top.map((x) => x.score);
    t.eq(scores, [...scores].sort((a, b) => b - a), "הפודיום מסודר מהניקוד הגבוה לנמוך");
    const best = Math.max(...ctx.earned);
    t.eq(top[0]?.score, best, "במקום הראשון הניקוד הגבוה ביותר");

    const ha = await env.call("host_answers", { code: ctx.code }, host);
    for (const row of ha.rows || []) {
      const i = NICKS.indexOf(row.nickname);
      t.eq([row.score, row.correct], [ctx.earned[i], ctx.corrects[i]], `ניקוד סופי של ${row.nickname}: ${ctx.earned[i]}, ${ctx.corrects[i]} הימורים נכונים`);
    }
    const last = (ha.rows || []).at(-1);
    t.eq([last?.nickname, last?.score], [NICKS[4], 0], "נועה במקום האחרון עם 0");

    const on = await env.call("host_show_awards", { code: ctx.code, show: true }, host);
    t.eq(on.state?.show_awards, true, "המנחה לחץ: 'אלופים נוספים' מוצגים");
    const aw = on.state?.awards || {};
    t.eq([aw.bets?.value, aw.bets?.players?.map((x) => x.nickname).sort()], [2, [NICKS[0], NICKS[1]].sort()], "מלך ההימורים: סבא וסבתא עם 2 הימורים נכונים");
    t.eq([aw.yes?.value, aw.yes?.players?.length, aw.yes?.more], [2, 3, 1], "ענו 'כן' הכי הרבה: 4 שחקנים עם 2, מוצגים 3 ו'עוד 1'");
    if (env.local) t.eq(aw.bonus?.value, 1000, "הכי מהיר: 1000 נקודות בונוס");
    t.eq((await state()).show_awards, true, "גם אחרי רענון מסך הקהל רואה את האלופים הנוספים");
    t.eq((await state()).sound, true, "צלילים פועלים כברירת מחדל");
    t.eq((await env.call("host_sound", { code: ctx.code, on: false }, host)).sound, false, "המנחה כיבה צלילים");
    t.eq((await state()).sound, false, "מסך הקהל יודע שהצלילים כבויים");
    t.eq((await env.call("host_sound", { code: ctx.code, on: false })).ok, false, "בלי מנחה אי אפשר לכבות צלילים");
    await env.call("host_sound", { code: ctx.code, on: true }, host);
    t.eq((await state()).sound, true, "המנחה הפעיל צלילים שוב");
    const off = await env.call("host_show_awards", { code: ctx.code, show: false }, host);
    t.eq(off.state?.show_awards, false, "'חזרה לפודיום' מסתיר אותם שוב");

    const fin = await env.call("my_result", { code: ctx.code, token: P(0).token });
    t.ok(fin.rank >= 1 && fin.rank <= 2, "בטלפון של סבא: מקום 1 או 2", fin);
  });

  return ctx;
}
