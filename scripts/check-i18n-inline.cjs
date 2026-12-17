// Ratchet for inline `language === 'ar'` translations in src/.
// New code uses t() and src/i18n/locales/*.ts. The total number of inline
// checks may only go down (moving code between files is fine). After removing
// some, run `node scripts/check-i18n-inline.cjs --update` to lower the
// baseline. The per-file numbers in the baseline are for reference.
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
const total = Object.values(sorted).reduce((a, b) => a + b, 0);
const allowedTotal = Object.values(baseline).reduce((a, b) => a + b, 0);
console.log(`Inline language checks: ${total} (baseline ${allowedTotal}).`);
if (total > allowedTotal) {
  console.log(`${total - allowedTotal} new inline language === 'ar' check(s). Use t() and the locale files. Files with more than their baseline:`);
  for (const [file, n] of Object.entries(sorted)) {
    if (n > (baseline[file] || 0)) console.log(`  ${file}: ${n} (baseline ${baseline[file] || 0})`);
  }
  process.exit(1);
}
if (total < allowedTotal) console.log('Fewer than the baseline: run with --update to lock in the progress.');
