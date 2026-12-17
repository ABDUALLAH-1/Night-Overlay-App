const fs = require('fs');
const path = require('path');

const protectedFiles = [
  'ar.ts',
  'NightMDT.tsx',
  'NightPhone.tsx',
  'phoneSocialEngine.ts'
];

let totalUnconditional = 0;

function scan(dir) {
  for (const item of fs.readdirSync(dir)) {
    const full = path.join(dir, item);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      if (item !== 'node_modules' && item !== '.git' && item !== 'dist') {
        scan(full);
      }
    } else if (full.endsWith('.ts') || full.endsWith('.tsx')) {
      if (protectedFiles.some(p => full.includes(p))) continue;
      const content = fs.readFileSync(full, 'utf8');
      const lines = content.split('\n');
      lines.forEach((line, idx) => {
        if (/[\u0600-\u06FF]/.test(line)) {
          // Check if line or preceding 2 lines have language conditional or t()
          const context = lines.slice(Math.max(0, idx - 2), idx + 1).join(' ');
          const isConditional = context.includes('language') || context.includes('lang') || context.includes('labelAr') || context.includes('locale') || context.includes('t(');
          if (!isConditional) {
            console.log(`Unconditional Arabic in ${full}:${idx + 1} -> ${line.trim()}`);
            totalUnconditional++;
          }
        }
      });
    }
  }
}

scan('src');
console.log(`Scan completed. Found ${totalUnconditional} potentially unconditional Arabic lines.`);
if (totalUnconditional > 0) process.exit(1);

// Inline `language === 'ar'` checks are the old way to translate. Use t() and
// the locale files instead. Each file may keep the checks it has today (the
// baseline) but not add new ones. Run with --update after removing some.
require('./check-i18n-inline.cjs');
