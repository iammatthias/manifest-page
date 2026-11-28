// Builds the standalone `manifest` executables that a GitHub release carries, and their SHA256SUMS.
//
//   bun scripts/binaries.ts [outdir]     default outdir: dist/release
//
// Asset names carry no version, so install.sh finds them in any release. Signing needs the macOS
// keychain; the Linux builds check links and files.
import { $ } from 'bun';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Asset suffix, and the Bun target that builds it. The x64 builds use the baseline CPU target, so they run on CPUs without AVX2. */
const TARGETS = {
  'darwin-arm64': 'bun-darwin-arm64',
  'darwin-x64': 'bun-darwin-x64-baseline',
  'linux-x64': 'bun-linux-x64-baseline',
  'linux-arm64': 'bun-linux-arm64',
} as const;

const root = join(import.meta.dir, '..');
const out = resolve(process.argv[2] ?? join(root, 'dist/release'));
mkdirSync(out, { recursive: true });

const sums: string[] = [];
for (const [name, target] of Object.entries(TARGETS)) {
  const file = `manifest-${name}`;
  // A compiled command never reads a .env or bunfig.toml from the directory it runs in.
  await $`bun build src/main.ts --compile --target=${target} --no-compile-autoload-dotenv --no-compile-autoload-bunfig --outfile ${join(out, file)}`.cwd(root).quiet();
  if (name.startsWith('darwin')) {
    // A cross-compiled darwin-x64 build carries an invalid signature, and arm64 macOS runs nothing unsigned, so sign both ad hoc.
    if (process.platform !== 'darwin') throw new Error('The macOS builds are signed with codesign: run this on macOS.');
    await $`codesign --force --sign - ${join(out, file)}`.quiet();
    await $`codesign --verify ${join(out, file)}`.quiet();
  }
  const hash = new Bun.CryptoHasher('sha256').update(readFileSync(join(out, file))).digest('hex');
  sums.push(`${hash}  ${file}`);
  console.log(`${file}  ${hash}`);
}
// `bun build --compile` leaves a temporary `.<hex>-00000000.bun-build` file in the package directory.
for (const name of readdirSync(root)) if (/^\.[0-9a-f]+-0+\.bun-build$/.test(name)) rmSync(join(root, name));
writeFileSync(join(out, 'SHA256SUMS'), `${sums.join('\n')}\n`);
console.log(`Wrote ${Object.keys(TARGETS).length} binaries and SHA256SUMS to ${out}`);
