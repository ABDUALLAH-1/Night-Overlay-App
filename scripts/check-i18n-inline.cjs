// Ratchet for inline `language === 'ar'` translations in src/.
// New code uses t() and src/i18n/locales/*.ts. A file may keep the inline
// checks listed in the baseline, never more. After removing some, run
// `node scripts/check-i18n-inline.cjs --update` to lower the baseline.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const baselinePath = path.join(__dirname, 'i18n-inline-baseline.json');
const pattern = /\blang(?:uage)?\s*[!=]==?\s*['"]ar['"]|['"]ar['"]\s*[!=]==?\s*\blang(?:uage)?\b/g;

function scan(dir, counts) {
  for (const item of fs.readdirSync(dir)) {
    const full = path.join(dir, item);
    if (fs.statSync(full).isDirectory()) {
      if (item !== 'node_modules' && item !== 'dist') scan(full, counts);
    } else if (/\.tsx?$/.test(item)) {
      const n = (fs.readFileSync(full, 'utf8').match(pattern) || []).length;
      if (n > 0) counts[path.relative(root, full).split(path.sep).join('/')] = n;
    }
  }
  return counts;
}

const counts = scan(path.join(root, 'src'), {});
const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));

if (process.argv.includes('--update')) {
  fs.writeFileSync(baselinePath, JSON.stringify(sorted, null, 2) + '\n');
  console.log(`Baseline updated: ${Object.values(sorted).reduce((a, b) => a + b, 0)} inline checks in ${Object.keys(sorted).length} files.`);
  process.exit(0);
}

const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
let failed = false;
for (const [file, n] of Object.entries(sorted)) {
  const allowed = baseline[file] || 0;
  if (n > allowed) {
    console.log(`${file}: ${n} inline language === 'ar' checks, baseline allows ${allowed}. Use t() and the locale files.`);
    failed = true;
  }
}
const total = Object.values(sorted).reduce((a, b) => a + b, 0);
const allowedTotal = Object.values(baseline).reduce((a, b) => a + b, 0);
console.log(`Inline language checks: ${total} (baseline ${allowedTotal}).`);
if (total < allowedTotal) console.log('Fewer than the baseline: run with --update to lock in the progress.');
if (failed) process.exit(1);
