import { existsSync, mkdirSync } from 'node:fs';
import { basename } from 'node:path';
import { INDEX, flagStale, isPresent, makeCopy, pullRequest, readJson, refuseLinks, run, selectFiles, statePath, writeJson } from './lib.mjs';

const pr = pullRequest();
if (!pr) throw new Error('Decodie Analyze only runs on pull_request events');
refuseLinks();

const changed = run('gh', [
  'api', '--paginate', `repos/${process.env.GITHUB_REPOSITORY}/pulls/${pr.number}/files?per_page=100`,
  '--jq', '.[] | {filename, status, changes}',
]).split('\n').filter(Boolean).map((line) => JSON.parse(line));

const files = selectFiles(changed, {
  include: process.env.INCLUDE,
  exclude: process.env.EXCLUDE,
  max: Number(process.env.MAX_FILES) || 0,
});

mkdirSync('.decodie/sessions', { recursive: true });
if (!existsSync(INDEX)) {
  writeJson(INDEX, { version: '1.0', project: basename(process.env.GITHUB_REPOSITORY), entries: [] });
}
const index = readJson(INDEX);

let stale = [];
if (process.env.FLAG_STALE === 'true') {
  const seen = new Map();
  const quiet = { stdio: ['ignore', 'pipe', 'ignore'] };
  const verified = index.entries.some((entry) => entry.verified_sha);
  // Checkouts are shallow by default, which would make every verified entry look stale.
  if (verified && run('git', ['rev-parse', '--is-shallow-repository']).trim() === 'true') {
    console.log('::warning::Stale entries were not checked. Set fetch-depth: 0 on actions/checkout to enable this.');
  } else {
    stale = flagStale(index, (sha) => {
      if (!/^[0-9a-f]{7,40}$/.test(sha)) return null;
      if (!seen.has(sha)) {
        try {
          seen.set(sha, new Set(run('git', ['diff', '--name-only', '-z', `${sha}..HEAD`], quiet).split('\0')));
        } catch {
          seen.set(sha, null); // unknown commit: the skill treats these entries as stale
        }
      }
      return seen.get(sha);
    });
    if (stale.length > 0) writeJson(INDEX, index);
  }
}

makeCopy();

const day = new Date().toISOString().slice(0, 10);
let number = 1;
const id = () => `analyze-${day}-${String(number).padStart(3, '0')}`;
while (isPresent(`.decodie/sessions/${id()}.json`)) number += 1;

writeJson(statePath(), { files, stale, sessionId: id(), before: index.entries });
console.log(`Files to analyze: ${files.length}${files.map((file) => `\n  ${file}`).join('')}`);
console.log(`Newly stale entries: ${stale.length}`);
