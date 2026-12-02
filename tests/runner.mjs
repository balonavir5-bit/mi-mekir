// מריץ בדיקות קטן עם פלט בעברית. כל בדיקה מדפיסה ✓ או ✗, ובסוף יש סיכום.

export function createRunner() {
  const results = [];
  let section = "";
  return {
    section(name) {
      section = name;
      console.log(`\n▶ ${name}`);
    },
    ok(cond, label, got) {
      const pass = !!cond;
      results.push({ section, label, pass });
      const extra = !pass && got !== undefined ? `\n      קיבלנו: ${JSON.stringify(got)}` : "";
      console.log(`  ${pass ? "✓" : "✗"} ${label}${extra}`);
      return pass;
    },
    eq(actual, expected, label) {
      const pass = JSON.stringify(actual) === JSON.stringify(expected);
      results.push({ section, label, pass });
      const extra = pass ? "" : `\n      ציפינו: ${JSON.stringify(expected)}\n      קיבלנו: ${JSON.stringify(actual)}`;
      console.log(`  ${pass ? "✓" : "✗"} ${label}${extra}`);
      return pass;
    },
    crash(err) {
      results.push({ section, label: "הבדיקה קרסה", pass: false });
      console.log(`  ✗ החלק "${section}" קרס: ${err?.stack || err}`);
    },
    summary() {
      const failed = results.filter((r) => !r.pass);
      console.log("\n" + "=".repeat(50));
      if (!failed.length) {
        console.log(`✅ כל ${results.length} הבדיקות עברו.`);
      } else {
        console.log(`❌ ${failed.length} מתוך ${results.length} בדיקות נכשלו:`);
        for (const f of failed) console.log(`   • ${f.section}: ${f.label}`);
      }
      console.log("=".repeat(50));
      return failed.length;
    },
  };
}

// מריץ חלק אחד. אם הוא קורס, רושמים כשל וממשיכים לחלק הבא.
export async function part(t, name, fn) {
  t.section(name);
  try { await fn(); } catch (e) { t.crash(e); }
}
