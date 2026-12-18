/**
 * Bundles and runs the panel behaviour tests with esbuild, in Node with a
 * jsdom window (same approach as module-tests.mjs).
 */

import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const outfile = path.resolve('node_modules/.tmp/panels.test.mjs');
const domSetup = path.resolve('node_modules/.tmp/dom-setup.mjs');
const common = { bundle: true, platform: 'node', format: 'esm', target: 'node22', packages: 'external', logLevel: 'warning' };

// The DOM must exist before react-dom loads (see tests/helpers/dom-setup.ts).
await build({ ...common, entryPoints: ['tests/helpers/dom-setup.ts'], outfile: domSetup });
await import(pathToFileURL(domSetup).href);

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
