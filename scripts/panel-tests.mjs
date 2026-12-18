/**
 * Bundles and runs the panel behaviour tests with esbuild, in Node with a
 * jsdom window (same approach as module-tests.mjs).
 */

import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const outfile = path.resolve('node_modules/.tmp/panels.test.mjs');

await build({
  entryPoints: ['tests/panels.test.tsx'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile,
  tsconfig: 'tsconfig.app.json',
  jsx: 'automatic',
  packages: 'external',
  logLevel: 'warning',
});

await import(pathToFileURL(outfile).href);
