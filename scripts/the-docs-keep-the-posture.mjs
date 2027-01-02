#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const TERMS_FILE = 'scripts/posture-terms.sha256';
const EXEMPTIONS_FILE = 'scripts/posture-exemptions.md';
const CANARY_FILE = 'scripts/posture-canary.txt';

const API = 'https://api.github.com';
const TOKEN = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
const REPO = process.env.GITHUB_REPOSITORY || '';
const OWNER_LOGIN = 'erinem808';
const OVERRIDE_PHRASE = 'ERINEM TYPED THIS SENTENCE IN THIS PR BODY';

async function api(path) {
  const res = await fetch(`${API}${path}`, {
    headers: {
      accept: 'application/vnd.github+json',
      ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
    },
  });
  if (!res.ok) die([`GitHub answered ${res.status} for ${path}`]);
  return res.json();
}

function die(lines) {
  console.error('\nTHE DOCS KEEP THE POSTURE — REFUSED\n');
  for (const l of lines) console.error('  ' + l);
  console.error('');
  process.exit(1);
}

function salt() {
  const s = (process.env.POSTURE_SALT ?? '').trim();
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

const prNumber = Number(process.env.PR_NUMBER || 0);
let override = null;
let stale = [];

if (prNumber && REPO) {
  const reviews = await api(`/repos/${REPO}/pulls/${prNumber}/reviews?per_page=100`);
  const said = (Array.isArray(reviews) ? reviews : []).filter(
    (r) =>
      r?.user?.login === OWNER_LOGIN &&
      typeof r.body === 'string' &&
      r.body.includes(OVERRIDE_PHRASE),
  );
  override = said.find((r) => r.commit_id === head) ?? null;
  stale = said.filter((r) => r.commit_id !== head);
}

if (override) {
  console.log('');
  for (const l of lines) console.log(`  would fail  ${l}`);
  console.log('');
  console.log(`  ${OWNER_LOGIN} typed the sentence, on this exact commit.`);
  console.log(`      review ${override.id}  commit ${String(head).slice(0, 9)}`);
  console.log('');
  process.exit(0);
}

if (stale.length > 0) {
  lines.push('');
  lines.push(`${OWNER_LOGIN} typed the sentence, but on an EARLIER commit:`);
  for (const s of stale) {
    lines.push(`    review ${s.id}  saw ${String(s.commit_id).slice(0, 9)}, head is now ${String(head).slice(0, 9)}`);
  }
  lines.push('It has to be typed again on the commit that is actually being read.');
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
  'If it belongs in public just this once, the sentence is typed in a review',
  'on this exact commit, by the account holder, and nothing else clears it:',
  '',
  `    ${OVERRIDE_PHRASE}`,
]);
