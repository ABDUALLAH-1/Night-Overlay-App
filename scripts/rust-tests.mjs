// Runs the Rust unit tests on Windows.
//
// tauri-build embeds the Common-Controls v6 manifest into the app binary only,
// so a plain `cargo test` exe exits with STATUS_ENTRYPOINT_NOT_FOUND. This
// builds the test executables, writes the same manifest beside each one (a
// side-by-side manifest), then runs `cargo test`. Extra arguments are passed
// through, e.g. `npm run test:rust -- server::`.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const srcTauri = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src-tauri');
const passthrough = process.argv.slice(2);

const MANIFEST = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency>
    <dependentAssembly>
      <assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*" />
    </dependentAssembly>
  </dependency>
</assembly>
`;

const build = spawnSync('cargo', ['test', '--no-run', '--message-format=json-render-diagnostics'], {
  cwd: srcTauri,
  encoding: 'utf8',
  maxBuffer: 256 * 1024 * 1024,
  stdio: ['ignore', 'pipe', 'inherit'],
});
if (build.status !== 0) process.exit(build.status ?? 1);

const testExes = build.stdout
  .split('\n')
  .filter((line) => line.startsWith('{'))
  .map((line) => JSON.parse(line))
  .filter((msg) => msg.reason === 'compiler-artifact' && msg.profile?.test && msg.executable)
  .map((msg) => msg.executable);

if (process.platform === 'win32') {
  for (const exe of testExes) writeFileSync(`${exe}.manifest`, MANIFEST);
}

const run = spawnSync('cargo', ['test', ...passthrough], { cwd: srcTauri, stdio: 'inherit' });
process.exit(run.status ?? 1);
