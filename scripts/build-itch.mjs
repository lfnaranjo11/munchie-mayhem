#!/usr/bin/env node
/**
 * scripts/build-itch.mjs - builds the browser bundle for itch.io.
 *
 *   npm run build:itch
 *   -> dist/munchie-mayhem-itch.zip
 *
 * ── WHY A SCRIPT RATHER THAN ZIPPING BY HAND ─────────────────────────
 * itch.io requires index.html at the ROOT of the zip. Zipping the repo
 * folder puts it at munchie-mayhem/index.html instead, which itch
 * rejects - and you only find out after uploading. This script gets that
 * right every time, and then CHECKS ITS OWN OUTPUT rather than trusting
 * it: index.html present at the root, and every relative import in the
 * bundle actually resolving. Shipping a bundle with one missing file
 * produces a blank canvas in an iframe with no error anyone can see,
 * which is the worst failure mode this project has had.
 *
 * Server-only code (the Node/Cloudflare room host) is deliberately left
 * out. If that exclusion ever breaks a browser import, the resolve check
 * below fails the build instead of shipping it.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'dist');
const STAGE = path.join(OUT_DIR, 'itch');
const ZIP = path.join(OUT_DIR, 'munchie-mayhem-itch.zip');

/** Everything the browser needs. Anything not listed is not shipped. */
const INCLUDE = ['index.html', 'src', 'styles', 'config'];

/**
 * Server-only modules. They live under src/ for cohesion but never run in
 * a browser, so they are stripped. The import check below is what makes
 * this safe to do.
 */
const EXCLUDE = [
  path.join('src', 'network', 'GameRoom.js'),
  path.join('src', 'network', 'InputSource.js'),
];

function rimraf(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

function copyInto(relSource) {
  const from = path.join(ROOT, relSource);
  const to = path.join(STAGE, relSource);
  if (!fs.existsSync(from)) throw new Error(`missing source: ${relSource}`);
  fs.cpSync(from, to, { recursive: true });
}

function walk(dir, hit = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, hit);
    else hit.push(full);
  }
  return hit;
}

/**
 * Fails the build if any relative import points at a file that is not in
 * the bundle. This is the check that turns "blank screen on itch" into a
 * build error with a filename.
 */
function verifyImports() {
  const broken = [];
  let checked = 0;
  for (const file of walk(STAGE)) {
    if (!file.endsWith('.js')) continue;
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
      checked++;
      const target = path.resolve(path.dirname(file), match[1]);
      if (!fs.existsSync(target)) {
        broken.push(`${path.relative(STAGE, file)} -> ${match[1]}`);
      }
    }
  }
  return { checked, broken };
}

// ---- build ----------------------------------------------------------
rimraf(OUT_DIR);
fs.mkdirSync(STAGE, { recursive: true });

for (const item of INCLUDE) copyInto(item);
for (const rel of EXCLUDE) rimraf(path.join(STAGE, rel));

// itch.io hard requirement.
if (!fs.existsSync(path.join(STAGE, 'index.html'))) {
  console.error('build failed: index.html must sit at the bundle root');
  process.exit(1);
}

const { checked, broken } = verifyImports();
if (broken.length) {
  console.error(`build failed: ${broken.length} import(s) point outside the bundle`);
  for (const b of broken) console.error('  ' + b);
  console.error('\nEither add the file to INCLUDE, or stop importing it from browser code.');
  process.exit(1);
}

// `zip` ships on GitHub's ubuntu runners and on macOS; no npm dependency
// needed for a job this simple.
execFileSync('zip', ['-rq', ZIP, '.', '-x', '.*'], { cwd: STAGE });

const bytes = fs.statSync(ZIP).size;
const listing = execFileSync('unzip', ['-l', ZIP], { encoding: 'utf8' });
const rootIndex = listing.split('\n').some((line) => / index\.html$/.test(line));

console.log(`bundle:        ${path.relative(ROOT, ZIP)}`);
console.log(`size:          ${(bytes / 1024).toFixed(0)} KB`);
console.log(`imports check: ${checked} resolved, 0 broken`);
console.log(`index.html at zip root: ${rootIndex ? 'yes' : 'NO'}`);

if (!rootIndex) {
  console.error('build failed: index.html is not at the zip root');
  process.exit(1);
}
// Poki caps the initial download at 8 MB; itch is far looser, but
// staying small is the whole reason this game loads instantly.
if (bytes > 8 * 1024 * 1024) {
  console.error('build failed: bundle exceeds the 8 MB portal budget');
  process.exit(1);
}
console.log('\nOK - ready to upload to itch.io');
