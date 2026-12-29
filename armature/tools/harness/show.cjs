const fs = require("fs");
let r; try { r = JSON.parse(fs.readFileSync(process.argv[2], "utf8")); } catch { console.log("NO RESULT, exit", process.argv[3]); process.exit(); }
const s = (x) => x === undefined ? "" : " -> " + (typeof x === "string" ? x : JSON.stringify(x)).slice(0, 700);
console.log(`${r.script} on ${require("path").basename(r.app)}: ${r.checks.filter((c) => c.ok).length}/${r.checks.length} pass${r.error ? "  ERROR " + r.error : ""}`);
for (const c of r.checks) console.log((c.ok ? "ok   " : "FAIL ") + c.name + s(c.got));
for (const n of r.notes) console.log("note " + (typeof n === "string" ? n : JSON.stringify(n)).slice(0, 1500));
for (const c of r.console.filter((c) => !/^info|^debug/.test(c)).slice(0, 12)) console.log("console " + c);
