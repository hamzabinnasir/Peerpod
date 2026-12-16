// Tiny helper: node _apply.js _edits_x.js  -> applies [old, new] pairs to a file, each old must match exactly once
// (or pass a third element = expected count, or 'all').
const fs = require('fs');
const spec = require('./' + process.argv[2]);
let t = fs.readFileSync(spec.file, 'utf8');
const crlf = t.includes('\r\n');
if (crlf) t = t.replace(/\r\n/g, '\n');
let ok = 0, bad = 0;
for (const [oldS, newS, n] of spec.edits) {
  const count = t.split(oldS).length - 1;
  const want = n === 'all' ? count : n || 1;
  if (count === 0 || count !== want) {
    bad++;
    console.log(`FAIL (${count} matches, wanted ${want}): ${oldS.slice(0, 90).replace(/\n/g, '\\n')}`);
    continue;
  }
  t = t.split(oldS).join(newS);
  ok++;
}
if (crlf) t = t.replace(/\n/g, '\r\n');
fs.writeFileSync(spec.file, t, 'utf8');
console.log(`${spec.file}: ${ok} applied, ${bad} failed`);
