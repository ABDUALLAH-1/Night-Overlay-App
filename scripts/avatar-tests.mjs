/**
 * Bundles and runs the avatar identity lock self-tests with esbuild.
 * Keeping the runner in Node avoids adding a test framework or a TypeScript
 * loader to the production dependency tree.
 */

import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const outfile = path.resolve('node_modules/.tmp/avatar-lock.test.mjs');

await build({
  entryPoints: ['tests/avatar-lock.test.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile,
  external: ['mongodb'],
  logLevel: 'warning',
});

await import(pathToFileURL(outfile).href);
