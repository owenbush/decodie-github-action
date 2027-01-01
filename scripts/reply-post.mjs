import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  INDEX, anchorHash, commitEntries, filesAt, nextSessionId, openIndex, pullRequest, readEvent, refuseLinks, run, saveIndex, writeJson,
} from './lib.mjs';
import { readReply, renderOverview, renderReply, request } from './reply-lib.mjs';

const pr = pullRequest();
const { comment } = readEvent();
const { command, target } = request();
refuseLinks();

const { reply, overview, problems } = readReply(command);
if (problems.length > 0) throw new Error(`The model did not write a valid reply:\n- ${problems.join('\n- ')}`);

let body;
if (command === 'overview') body = renderOverview(overview, saveOverview());
else body = renderReply(command, reply);

const repo = `repos/${process.env.GITHUB_REPOSITORY}`;
// GitHub only accepts replies to the first comment of a review thread.
const place = comment.path
  ? `${repo}/pulls/${pr.number}/comments/${comment.in_reply_to_id ?? comment.id}/replies`
  : `${repo}/issues/${pr.number}/comments`;
run('gh', ['api', '--method', 'POST', place, '--input', '-', '--silent'], { input: JSON.stringify({ body }) });

/** Saves the overview, replacing an earlier one of the same target. Returns whether there was one. */
function saveOverview() {
  if (process.env.COMMIT !== 'true') return false;
  const index = openIndex();
  const old = index.entries.find((entry) => entry.decision_type === 'overview' && entry.sources?.length === 1 && entry.sources[0] === target);
  const { title, topics, purpose, structure, entry_points, dependencies } = overview;
  const time = new Date().toISOString();
  const sessionId = nextSessionId('overview');
  const sessionFile = `.decodie/sessions/${sessionId}.json`;
  const id = old?.id ?? `entry-${Math.floor(Date.parse(time) / 1000)}-${randomBytes(2).toString('hex')}`;
  const entry = {
    id, title, experience_level: 'foundational', topics, decision_type: 'overview', session_id: sessionId, timestamp: time,
    lifecycle: 'active', references: references(), external_docs: [], cross_references: old?.cross_references ?? [],
    content_file: `sessions/${sessionId}.json`, superseded_by: null, sources: [target],
  };
  writeJson(sessionFile, {
    session_id: sessionId, timestamp_start: time, timestamp_end: time,
    summary: `${old ? 'Regenerated' : 'Generated'} the overview of ${target}.`,
    entries: [{ id, title, decision_type: 'overview', purpose, structure, entry_points, dependencies }],
  });
  saveIndex(index, [entry, ...index.entries.filter((other) => other !== old)]);
  commitEntries(pr, [INDEX, sessionFile], 'overview from bot');
  return Boolean(old);
}

/** An overview of one file refers to that file. Its longest line is likely to be distinctive. */
function references() {
  if (target.endsWith('/') || filesAt([target]).length !== 1) return [];
  const lines = readFileSync(target, 'utf8').split('\n').map((line) => line.trim()).filter((line) => line && line.length <= 200);
  if (lines.length === 0) return [];
  const anchor = lines.reduce((longest, line) => (line.length > longest.length ? line : longest));
  return [{ file: target, anchor, anchor_hash: anchorHash(anchor) }];
}
