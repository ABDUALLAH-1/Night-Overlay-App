/**
 * Bundles and runs the module contract checks with esbuild (same approach as
 * avatar-tests.mjs: no test framework in the dependency tree).
 */

import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const outfile = path.resolve('node_modules/.tmp/modules.test.mjs');

await build({
  entryPoints: ['tests/modules.test.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile,
  tsconfig: 'tsconfig.app.json',
  packages: 'external',
  logLevel: 'warning',
});

await import(pathToFileURL(outfile).href);
