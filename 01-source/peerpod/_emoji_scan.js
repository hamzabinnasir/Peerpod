const fs = require('fs');
const path = require('path');
const files = [];
(function walk(d) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (/\.(tsx?|jsx?)$/.test(f)) files.push(p);
  }
})('src');
files.push('App.tsx');
const re = /[\p{Extended_Pictographic}\u2039\u203A\u2022\u2713\u2715\u2605\u2606\u00D7]/gu;
for (const f of files) {
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  let count = 0;
  const out = [];
  lines.forEach((l, i) => {
    const m = l.match(re);
    if (m) {
      count += m.length;
      out.push(`  ${i + 1}: ${l.trim().slice(0, 140)}`);
    }
  });
  console.log(`${f} (${lines.length} lines, ${count} symbols)`);
  if (process.argv[2] === 'v') console.log(out.join('\n'));
}
