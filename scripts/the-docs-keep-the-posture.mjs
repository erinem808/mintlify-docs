#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const TERMS_FILE = 'scripts/posture-terms.sha256';
const EXEMPTIONS_FILE = 'scripts/posture-exemptions.md';
const CANARY_FILE = 'scripts/posture-canary.txt';

function die(lines) {
  console.error('\nTHE DOCS KEEP THE POSTURE — REFUSED\n');
  for (const l of lines) console.error('  ' + l);
  console.error('');
  process.exit(1);
}

function salt() {
  const s = process.env.POSTURE_SALT ?? '';
  if (s.length < 16) {
    die([
      'POSTURE_SALT is absent or too short, so this check cannot run.',
      '',
      'It refuses rather than passing, because a check that cannot see',
      'is indistinguishable from a check that found nothing.',
      '',
      'On a pull request from a fork, repository secrets are withheld by',
      'GitHub and this is expected. Such a change needs a maintainer to',
      'bring the branch into this repository before it can be read.',
    ]);
  }
  return s;
}

function hashTerm(term, s) {
  return createHash('sha256').update(s + '\u0000' + term.toLowerCase()).digest('hex').slice(0, 32);
}

function tokenise(text) {
  return text
    .split(/[^A-Za-z0-9_-]+/)
    .filter((t) => t.length >= 3 && /[A-Za-z]/.test(t));
}

function loadHashes() {
  if (!existsSync(TERMS_FILE)) {
    die([`${TERMS_FILE} is missing. Nothing can be checked without it.`]);
  }
  const lines = readFileSync(TERMS_FILE, 'utf8').split('\n');
  const hashes = new Set();
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (!/^[0-9a-f]{32}$/.test(line)) {
      die([`${TERMS_FILE} holds a line that is not a 32-character hash: ${line.slice(0, 40)}`]);
    }
    hashes.add(line);
  }
  if (hashes.size === 0) {
    die([`${TERMS_FILE} holds no hashes, so this check would pass everything.`]);
  }
  return hashes;
}

function loadExemptions() {
  if (!existsSync(EXEMPTIONS_FILE)) return new Set();
  const out = new Set();
  for (const raw of readFileSync(EXEMPTIONS_FILE, 'utf8').split('\n')) {
    const m = raw.match(/^\s*-\s+`([^`]+)`\s+—\s+\S/);
    if (m) out.add(m[1].toLowerCase());
  }
  return out;
}

function addedLines(base, head) {
  const diff = execFileSync(
    'git',
    ['diff', '--unified=0', '--no-color', `${base}...${head}`, '--', '*.mdx', '*.md', '*.json', '*.js', '*.yml', '*.yaml'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const out = [];
  let file = null;
  let lineNo = 0;
  for (const line of diff.split('\n')) {
    const f = line.match(/^\+\+\+ b\/(.+)$/);
    if (f) { file = f[1]; continue; }
    const h = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (h) { lineNo = Number(h[1]); continue; }
    if (line.startsWith('+') && !line.startsWith('+++')) {
      out.push({ file, line: lineNo, text: line.slice(1) });
      lineNo += 1;
    }
  }
  return out;
}

function proveTheCheckStillSees(hashes, s, exempt) {
  if (!existsSync(CANARY_FILE)) {
    die([`${CANARY_FILE} is missing, so this check cannot prove it still detects anything.`]);
  }
  const canary = readFileSync(CANARY_FILE, 'utf8');
  const caught = tokenise(canary).filter((t) => !exempt.has(t.toLowerCase()) && hashes.has(hashTerm(t, s)));
  if (caught.length === 0) {
    die([
      'The canary was not caught.',
      '',
      'This check is meant to refuse a known sentinel term every time it runs.',
      'It did not, which means the term list, the salt or the matcher has moved',
      'and a clean result here would mean nothing.',
      '',
      'Do not narrow this check to make it pass. A narrowed check reads exactly',
      'like a cleaner repository.',
    ]);
  }
  return caught.length;
}

const base = process.env.POSTURE_BASE || process.argv[2];
const head = process.env.POSTURE_HEAD || process.argv[3] || 'HEAD';
if (!base) die(['No base commit given. Usage: the-docs-keep-the-posture.mjs <base> [head]']);

const s = salt();
const hashes = loadHashes();
const exempt = loadExemptions();
const canaryHits = proveTheCheckStillSees(hashes, s, exempt);

const findings = [];
for (const { file, line, text } of addedLines(base, head)) {
  if (file === CANARY_FILE || file === TERMS_FILE || file === EXEMPTIONS_FILE) continue;
  for (const token of tokenise(text)) {
    const t = token.toLowerCase();
    if (exempt.has(t)) continue;
    if (hashes.has(hashTerm(token, s))) {
      findings.push({ file, line, token });
    }
  }
}

console.log(`the-docs-keep-the-posture: ${hashes.size} terms watched, ${exempt.size} exempt, canary caught ${canaryHits}`);

if (findings.length === 0) {
  console.log('passed — nothing added in this change names anything held back.');
  process.exit(0);
}

const seen = new Set();
const lines = [];
for (const f of findings) {
  const key = `${f.file}:${f.line}:${f.token}`;
  if (seen.has(key)) continue;
  seen.add(key);
  lines.push(`${f.file}:${f.line} adds a term this repository does not carry`);
}

const excepted = Number(process.env.POSTURE_EXCEPTION || 0) > 0;
if (excepted) {
  const by = process.env.POSTURE_EXCEPTION_BY || 'the account holder';
  console.log('');
  console.log(`EXCEPTION GRANTED BY ${by.toUpperCase()} FOR THIS COMMIT`);
  console.log('');
  for (const l of lines) console.log('  ' + l);
  console.log('');
  console.log(`  ${lines.length} line(s) let through that would otherwise refuse.`);
  console.log('  The exception covers this commit only. A new push refuses again');
  console.log('  until it is granted on the commit that was actually read.');
  process.exit(0);
}

die([
  ...lines,
  '',
  'The term itself is not printed here, because this runs in public.',
  'Open the line in your editor; it will be obvious which word it is.',
  '',
  'If the term genuinely belongs in public documentation, it is added to',
  `${EXEMPTIONS_FILE} with a written reason, in the same change.`,
  '',
  'If it belongs in public just this once, the account holder grants that',
  'by review. Nothing else clears this check.',
]);
