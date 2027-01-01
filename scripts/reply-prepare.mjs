import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyPath, makeCopy, pullRequest, refuseLinks, run } from './lib.mjs';
import { DIFF, OVERVIEW, REPLY } from './reply-lib.mjs';

const pr = pullRequest();
refuseLinks();
makeCopy();
// A pull request could contain these, which must not be mistaken for what the model writes.
for (const file of [REPLY, OVERVIEW, DIFF]) rmSync(join(copyPath(), file), { recursive: true, force: true });

try {
  const diff = run('gh', ['api', '-H', 'Accept: application/vnd.github.diff', `repos/${process.env.GITHUB_REPOSITORY}/pulls/${pr.number}`]);
  writeFileSync(join(copyPath(), DIFF), diff);
} catch {
  console.log('::warning::GitHub did not provide the diff, which happens when it is very large. The model only sees the code.');
}
