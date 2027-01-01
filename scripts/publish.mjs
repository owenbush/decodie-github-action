import {
  INDEX, MARKER, commitEntries, pullRequest, readEvent, readJson, readResult, refuseLinks, renderComment, run, saveIndex, statePath,
  writeJson,
} from './lib.mjs';

const pr = pullRequest();
const repo = process.env.GITHUB_REPOSITORY;
const { files, stale, sessionId, before } = readJson(statePath());
const sessionFile = `.decodie/sessions/${sessionId}.json`;
refuseLinks();

const { added, session, problems } = readResult({ sessionId, before });
if (problems.length > 0) {
  throw new Error(`The model wrote invalid entries, so nothing was published:\n- ${problems.join('\n- ')}`);
}
if (session) writeJson(sessionFile, session);
else if (files.length > 0) console.log('::warning::The model did not write any entries.');

// Keep existing entries as they were, whatever the model did to them.
saveIndex(readJson(INDEX), [...added, ...before]);
console.log(`New entries: ${added.length}`);

// Someone who asked for this in a comment always gets an answer.
const requested = Boolean(readEvent().comment);
const changed = added.length > 0 || stale.length > 0;
if (!changed && !requested) process.exit(0);

if (changed && process.env.COMMIT === 'true') {
  commitEntries(pr, [INDEX, ...(session ? [sessionFile] : [])], 'entries from PR analysis');
}

if (process.env.COMMENT === 'true') {
  const input = JSON.stringify({ body: renderComment({ added, session, stale }) });
  const existing = requested ? undefined : run('gh', [
    'api', '--paginate', `repos/${repo}/issues/${pr.number}/comments?per_page=100`,
    '--jq', `.[] | select(.user.type == "Bot" and (.body | startswith("${MARKER}"))) | .id`,
  ]).split('\n').filter(Boolean)[0];
  const target = existing
    ? ['--method', 'PATCH', `repos/${repo}/issues/comments/${existing}`]
    : ['--method', 'POST', `repos/${repo}/issues/${pr.number}/comments`];
  run('gh', ['api', ...target, '--input', '-', '--silent'], { input });
}
