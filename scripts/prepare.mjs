import {
  INDEX, filesAt, flagStale, isOwnCommit, makeCopy, nextSessionId, openIndex, patterns, pullRequest, readEvent, refuseLinks, run,
  selectFiles, statePath, writeJson,
} from './lib.mjs';

const pr = pullRequest();
refuseLinks();

const paths = patterns(process.env.FILES);
let changed;
if (paths.length > 0) changed = filesAt(paths);
else if (readEvent().action === 'synchronize' && isOwnCommit()) {
  console.log('The last commit only added Decodie entries.');
  changed = [];
} else {
  changed = run('gh', [
    'api', '--paginate', `repos/${process.env.GITHUB_REPOSITORY}/pulls/${pr.number}/files?per_page=100`,
    '--jq', '.[] | {filename, status, changes}',
  ]).split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

const files = selectFiles(changed, {
  include: process.env.INCLUDE,
  exclude: process.env.EXCLUDE,
  max: Number(process.env.MAX_FILES) || 0,
});
const index = openIndex();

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

writeJson(statePath(), { files, stale, sessionId: nextSessionId('analyze'), before: index.entries });
console.log(`Files to analyze: ${files.length}${files.map((file) => `\n  ${file}`).join('')}`);
console.log(`Newly stale entries: ${stale.length}`);
