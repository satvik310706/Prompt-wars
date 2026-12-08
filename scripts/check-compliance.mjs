#!/usr/bin/env node
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MAX_REPO_BYTES = 10 * 1024 * 1024; // 10 MB hard limit
const MAX_AGENTS_MD_BYTES = 24_000; // Antigravity per-rule file cap
const REQUIRED_README_SECTIONS = [
  'Chosen Vertical',
  'Approach and Logic',
  'How the Solution Works',
  'Assumptions Made',
];

const args = new Set(process.argv.slice(2));
const requireReadme = args.has('--require-readme');
const checkRemote = args.has('--check-remote');
const root = process.cwd();

function run(cmd) {
  return execSync(cmd, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function getDirSizeBytes(dirPath, excludeNames = new Set()) {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (excludeNames.has(entry.name)) continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      total += getDirSizeBytes(fullPath, excludeNames);
    } else if (entry.isFile()) {
      total += fs.statSync(fullPath).size;
    }
  }
  return total;
}

const failures = [];
const info = [];

// 1. Verify single local branch = main
const branches = run('git branch --format="%(refname:short)"')
  .split(/\r?\n/)
  .map((b) => b.trim())
  .filter(Boolean);
if (branches.length !== 1 || branches[0] !== 'main') {
  failures.push(`Expected single local branch "main", found: ${branches.join(', ') || 'none'}`);
} else {
  info.push('Local branches: [main] (single branch OK)');
}

// 2. Optional remote branch check
if (checkRemote) {
  try {
    const remoteHeads = run('git ls-remote --heads origin')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.split(/\s+/)[1]?.replace('refs/heads/', ''));
    if (remoteHeads.length !== 1 || remoteHeads[0] !== 'main') {
      failures.push(`Expected single remote branch "main", found: ${remoteHeads.join(', ') || 'none'}`);
    } else {
      info.push('Remote branches: [main] (single branch OK)');
    }
  } catch (err) {
    failures.push(`Failed to inspect remote branches: ${err.message}`);
  }
}

// 3. Verify total repo size (tracked files + .git) < 10 MB
const trackedFiles = run('git ls-files')
  .split(/\r?\n/)
  .map((f) => f.trim())
  .filter(Boolean);

let trackedBytes = 0;
for (const relPath of trackedFiles) {
  const fullPath = path.join(root, relPath);
  if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
    trackedBytes += fs.statSync(fullPath).size;
  }
}
const gitDirBytes = getDirSizeBytes(path.join(root, '.git'));
const workingExcludingIgnoredBytes = getDirSizeBytes(
  root,
  new Set(['.git', 'node_modules', '.venv', 'venv', 'dist', 'build', 'coverage', 'bundle.mjs'])
);
const totalComparableBytes = Math.max(trackedBytes, workingExcludingIgnoredBytes) + gitDirBytes;

if (totalComparableBytes >= MAX_REPO_BYTES) {
  failures.push(
    `Repository footprint ${(totalComparableBytes / (1024 * 1024)).toFixed(2)} MB exceeds 10 MB limit.`
  );
} else {
  info.push(
    `Repository size: ${(totalComparableBytes / 1024).toFixed(1)} KB (.git=${(gitDirBytes / 1024).toFixed(1)} KB, files=${(Math.max(trackedBytes, workingExcludingIgnoredBytes) / 1024).toFixed(1)} KB) < 10 MB OK`
  );
}

// 4. Verify no sensitive files are tracked in git
const forbiddenTracked = trackedFiles.filter((file) => {
  const base = path.basename(file);
  if (base === '.env.example') return false;
  return (
    base === '.env' ||
    base.startsWith('.env.') ||
    /\.(pem|key)$/i.test(base) ||
    file.startsWith('node_modules/')
  );
});
if (forbiddenTracked.length > 0) {
  failures.push(`Sensitive or dependency files tracked in Git: ${forbiddenTracked.join(', ')}`);
} else {
  info.push('Tracked file hygiene: no secrets or dependencies committed OK');
}

// 5. Verify AGENTS.md meets Antigravity rule constraints
const agentsPath = path.join(root, 'AGENTS.md');
if (!fs.existsSync(agentsPath)) {
  failures.push('Missing AGENTS.md persistent system guidelines file at repository root.');
} else {
  const agentsBytes = fs.statSync(agentsPath).size;
  const agentsText = fs.readFileSync(agentsPath, 'utf8');
  if (agentsText.startsWith('---')) {
    failures.push('AGENTS.md must NOT start with YAML frontmatter.');
  } else if (agentsBytes > MAX_AGENTS_MD_BYTES) {
    failures.push(`AGENTS.md is ${agentsBytes} bytes, exceeding Antigravity 24,000-byte rule limit.`);
  } else {
    info.push(`AGENTS.md: ${agentsBytes} bytes (< 24,000 byte limit, no frontmatter) OK`);
  }
}

// 6. Optional README submission section check
if (requireReadme) {
  const readmePath = path.join(root, 'README.md');
  if (!fs.existsSync(readmePath)) {
    failures.push('Missing README.md.');
  } else {
    const readmeText = fs.readFileSync(readmePath, 'utf8').toLowerCase();
    const missing = REQUIRED_README_SECTIONS.filter(
      (section) => !readmeText.includes(section.toLowerCase())
    );
    if (missing.length > 0) {
      failures.push(`README.md missing required sections: ${missing.join(', ')}`);
    } else {
      info.push('README.md: all 4 mandatory submission sections present OK');
    }
  }
}

for (const line of info) {
  console.log(`[PASS] ${line}`);
}

if (failures.length > 0) {
  for (const err of failures) {
    console.error(`[FAIL] ${err}`);
  }
  process.exit(1);
}
