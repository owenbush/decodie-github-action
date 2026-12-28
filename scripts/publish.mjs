import { INDEX, MARKER, pullRequest, readJson, readResult, refuseLinks, renderComment, run, statePath, writeJson } from './lib.mjs';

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
const { version, project } = readJson(INDEX);
const entries = [...added, ...before].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
writeJson(INDEX, { version, project, entries });
console.log(`New entries: ${added.length}`);

if (added.length === 0 && stale.length === 0) process.exit(0);

if (process.env.COMMIT === 'true') {
  if (pr.head.repo?.full_name !== repo) {
    console.log('::warning::Entries were not committed because this pull request comes from a fork.');
  } else if (run('git', ['rev-parse', 'HEAD']).trim() === process.env.GITHUB_SHA) {
    // This is GitHub's temporary merge commit, which must not end up on the branch.
    throw new Error('Set ref: ${{ github.head_ref }} on actions/checkout so entries can be committed');
  } else {
    run('git', ['add', '--', INDEX, ...(session ? [sessionFile] : [])]);
    run('git', [
      '-c', 'user.name=github-actions[bot]',
      '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
      'commit', '--no-verify', '-m', 'docs(decodie): auto-generated entries from PR analysis',
      '--', INDEX, ...(session ? [sessionFile] : []),
    ]);
    run('git', ['push', '--no-verify', 'origin', `HEAD:refs/heads/${pr.head.ref}`]);
  }
}

if (process.env.COMMENT === 'true') {
  const input = JSON.stringify({ body: renderComment({ added, session, stale }) });
  const existing = run('gh', [
    'api', '--paginate', `repos/${repo}/issues/${pr.number}/comments?per_page=100`,
    '--jq', `.[] | select(.user.type == "Bot" and (.body | startswith("${MARKER}"))) | .id`,
  ]).split('\n').filter(Boolean)[0];
  const target = existing
    ? ['--method', 'PATCH', `repos/${repo}/issues/comments/${existing}`]
    : ['--method', 'POST', `repos/${repo}/issues/${pr.number}/comments`];
  run('gh', ['api', ...target, '--input', '-', '--silent'], { input });
}
