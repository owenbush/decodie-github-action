import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export const INDEX = '.decodie/index.json';
export const statePath = () => join(process.env.RUNNER_TEMP, 'decodie-state.json');
export const copyPath = () => join(process.env.RUNNER_TEMP, 'decodie-copy');

export const run = (command, args, options = {}) =>
  execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });

export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
export const readEvent = () => readJson(process.env.GITHUB_EVENT_PATH);

/** The pull request that started this run, or that the comment that started it is on. */
export function pullRequest() {
  const { pull_request: pr, issue } = readEvent();
  if (pr) return pr;
  if (!issue?.pull_request) throw new Error('Decodie only runs on pull requests and their comments');
  return JSON.parse(run('gh', ['api', `repos/${process.env.GITHUB_REPOSITORY}/pulls/${issue.number}`]));
}

export const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

/** Unlike existsSync, this also sees symbolic links that lead nowhere. */
export const isPresent = (path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

/** A pull request could commit these as links that point somewhere else. */
export function refuseLinks() {
  for (const path of ['.decodie', INDEX, '.decodie/sessions']) {
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${path} is a symbolic link`);
  }
}

/** Reads the index, creating it first if needed. */
export function openIndex() {
  mkdirSync('.decodie/sessions', { recursive: true });
  if (!existsSync(INDEX)) {
    writeJson(INDEX, { version: '1.0', project: basename(process.env.GITHUB_REPOSITORY), entries: [] });
  }
  return readJson(INDEX);
}

export function saveIndex({ version, project }, entries) {
  entries.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  writeJson(INDEX, { version, project, entries });
}

export function nextSessionId(kind) {
  const day = new Date().toISOString().slice(0, 10);
  for (let number = 1; ; number += 1) {
    const id = `${kind}-${day}-${String(number).padStart(3, '0')}`;
    if (!isPresent(`.decodie/sessions/${id}.json`)) return id;
  }
}

const AUTHOR = '41898282+github-actions[bot]@users.noreply.github.com';
const COMMIT_PREFIX = 'docs(decodie): auto-generated';

/** Commits only the given files to the pull request branch. */
export function commitEntries(pr, files, what) {
  if (pr.head.repo?.full_name !== process.env.GITHUB_REPOSITORY) {
    console.log('::warning::Entries were not committed because this pull request comes from a fork.');
    return;
  }
  if (run('git', ['rev-parse', 'HEAD']).trim() === process.env.GITHUB_SHA) {
    // This is GitHub's temporary merge commit, which must not end up on the branch.
    throw new Error('Set ref: ${{ github.head_ref }} on actions/checkout so entries can be committed');
  }
  run('git', ['add', '--', ...files]);
  run('git', [
    '-c', 'user.name=github-actions[bot]', '-c', `user.email=${AUTHOR}`,
    'commit', '--no-verify', '-m', `${COMMIT_PREFIX} ${what}`, '--', ...files,
  ]);
  run('git', ['push', '--no-verify', 'origin', `HEAD:refs/heads/${pr.head.ref}`]);
}

/** Whether the last commit is one of ours, so there is nothing new to analyze. */
export const isOwnCommit = () => run('git', ['log', '-1', '--format=%ae %s']).startsWith(`${AUTHOR} ${COMMIT_PREFIX}`);

export const anchorHash = (anchor) => createHash('sha256').update(anchor).digest('hex').slice(0, 8);

/** Tracked regular files, so not symbolic links or submodules. */
const regularFiles = (specs = []) =>
  run('git', ['ls-files', '-s', '-z', '--', ...specs])
    .split('\0')
    .filter((line) => line.startsWith('100'))
    .map((line) => line.slice(line.indexOf('\t') + 1));

/**
 * Makes the copy of the repository that the model works in. It has no .git folder, which can hold the
 * GitHub token, and no symbolic links, which OpenCode would follow out of the repository.
 */
export function makeCopy() {
  const copy = copyPath();
  rmSync(copy, { recursive: true, force: true });
  mkdirSync(join(copy, '.decodie/sessions'), { recursive: true });
  for (const file of new Set([...regularFiles(), INDEX])) {
    if (/(^|\/)\.env(\.|$)/.test(file) || !existsSync(file) || !lstatSync(file).isFile()) continue;
    mkdirSync(dirname(join(copy, file)), { recursive: true });
    copyFileSync(file, join(copy, file));
  }
}

const SKIPPED =
  /(^|\/)(node_modules|vendor|dist|build|\.git|\.ddev|\.decodie)\/|(^|\/)(package-lock\.json|composer\.lock|yarn\.lock|pnpm-lock\.yaml)$|\.(min\.js|min\.css|map|png|jpe?g|gif|webp|ico|pdf|zip|gz|woff2?|ttf|eot|mp4|mp3)$/i;

export const patterns = (value) => (value ?? '').split(',').map((item) => item.trim()).filter(Boolean);

/** Tracked files at or below the given paths, in the format that selectFiles expects. */
export const filesAt = (paths) =>
  regularFiles(paths.map((path) => `:(literal)${path}`)).map((filename) => ({ filename, status: 'modified', changes: 0 }));

/** Picks the files to analyze. Git does the glob matching. */
export function selectFiles(changed, { include, exclude, max }) {
  const matching = (value) => regularFiles(patterns(value).map((glob) => `:(glob)${glob}`));
  const included = new Set(matching(include));
  // Listed separately because git ls-files ignores patterns that are both exclude and glob.
  if (patterns(exclude).length > 0) for (const file of matching(exclude)) included.delete(file);
  const files = changed
    .filter((file) => file.status !== 'removed' && included.has(file.filename) && !SKIPPED.test(file.filename))
    .sort((a, b) => b.changes - a.changes)
    .map((file) => file.filename);
  return max > 0 ? files.slice(0, max) : files;
}

/** Marks verified entries as stale when their source files changed since they were verified. */
export function flagStale(index, changedSince) {
  const flagged = [];
  for (const entry of index.entries) {
    const sources = entry.sources ?? (entry.references ?? []).map((reference) => reference.file);
    if (!entry.verified_sha || entry.stale || sources.length === 0) continue;
    const changed = changedSince(entry.verified_sha);
    const files = changed ? sources.filter((file) => changed.has(file)) : sources;
    if (files.length === 0) continue;
    entry.stale = true;
    flagged.push({ id: entry.id, title: entry.title, files: [...new Set(files)] });
  }
  return flagged;
}

const LEVELS = ['foundational', 'intermediate', 'advanced', 'ecosystem'];
const TYPES = ['explanation', 'rationale', 'pattern', 'warning', 'convention'];

const squash = (value) => value.replace(/\s+/g, ' ').trim();
export const isTextList = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');

/** Whether the anchor is in the file, ignoring differences in whitespace. Expects a tracked file. */
function anchorExists({ file, anchor }, tracked) {
  return squash(anchor) !== '' && tracked.has(file) && squash(readFileSync(file, 'utf8')).includes(squash(anchor));
}

/**
 * Reads what the model wrote in its copy, checks it and fills in the anchor hashes.
 * Must run in the original repository, so anchors are checked against the real files.
 */
export function readResult({ sessionId, before }) {
  const sessionFile = `.decodie/sessions/${sessionId}.json`;
  const written = join(copyPath(), sessionFile);
  const known = new Set(before.map((entry) => entry.id));
  try {
    const added = readJson(join(copyPath(), INDEX)).entries.filter((entry) => !known.has(entry.id));
    const session = existsSync(written) ? readJson(written) : null;
    let problems = [];
    if (session) problems = checkEntries(added, session, sessionId);
    else if (added.length > 0) problems = [`${sessionFile} is missing`];
    return { added, session, problems };
  } catch (error) {
    return { added: [], session: null, problems: [`the files could not be read: ${error.message}`] };
  }
}

/** Checks new entries and fills in the anchor hashes. Returns a list of problems. */
function checkEntries(added, session, sessionId) {
  const problems = [];
  const tracked = new Set(regularFiles());
  if (session.session_id !== sessionId) problems.push(`session_id should be ${sessionId}`);
  if (typeof session.summary !== 'string') problems.push('the session summary should be text');
  for (const key of ['timestamp_start', 'timestamp_end']) {
    if (Number.isNaN(Date.parse(session[key]))) problems.push(`the session ${key} should be a date and time`);
  }
  if (!Array.isArray(session.entries)) return [...problems, 'the session has no entries list'];
  const contents = new Map(session.entries.map((entry) => [entry.id, entry]));
  for (const entry of added) {
    const bad = (message) => problems.push(`${entry.id ?? 'entry without an id'}: ${message}`);
    if (!/^entry-\d+-[0-9a-f]{4}$/.test(entry.id ?? '')) bad('invalid id');
    if (typeof entry.title !== 'string' || !entry.title) bad('no title');
    if (!LEVELS.includes(entry.experience_level)) bad('invalid experience_level');
    if (!TYPES.includes(entry.decision_type)) bad('invalid decision_type');
    if (entry.session_id !== sessionId) bad('wrong session_id');
    if (entry.content_file !== `sessions/${sessionId}.json`) bad('wrong content_file');
    if (Number.isNaN(Date.parse(entry.timestamp))) bad('invalid timestamp');
    if (entry.lifecycle !== 'active') bad('lifecycle should be active');
    for (const key of ['topics', 'cross_references']) {
      if (!isTextList(entry[key])) bad(`${key} should be a list of text`);
    }
    if (!Array.isArray(entry.external_docs) || !entry.external_docs.every((doc) => typeof doc?.label === 'string' && /^https?:/.test(doc?.url))) {
      bad('external_docs should be a list of objects with label and url');
    }
    if (entry.superseded_by === undefined) entry.superseded_by = null;
    if (!Array.isArray(entry.references) || entry.references.length === 0) bad('no references');
    else {
      for (const reference of entry.references) {
        if (typeof reference?.file !== 'string' || typeof reference?.anchor !== 'string') {
          bad('references should be a list of objects with file, anchor and anchor_hash');
        } else if (!anchorExists(reference, tracked)) {
          bad(`this anchor is not in ${reference.file}: ${reference.anchor}`);
        } else reference.anchor_hash = anchorHash(reference.anchor);
      }
    }
    const content = contents.get(entry.id);
    if (!content) bad('missing from the session file');
    else {
      for (const key of ['title', 'code_snippet', 'explanation', 'alternatives_considered']) {
        if (typeof content[key] !== 'string') bad(`${key} should be text`);
      }
      if (!isTextList(content.key_concepts)) bad('key_concepts should be a list of text');
    }
  }
  const ids = new Set(added.map((entry) => entry.id));
  if (ids.size !== added.length) problems.push('entry ids are repeated');
  for (const id of contents.keys()) if (!ids.has(id)) problems.push(`${id}: missing from the index`);
  return problems;
}

export const MARKER = '<!-- decodie-analysis -->';
export const FOOTER = '\n---\n[Decodie](https://decodie.owenbush.dev)\n';
const MAX_COMMENT = 60_000;
// Stops text written by the model from notifying people.
export const text = (value) => String(value).replaceAll('@', '@\u200b');
export const inline = (value) => text(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replace(/\s+/g, ' ');

export function renderComment({ added, session, stale }) {
  const contents = new Map((session?.entries ?? []).map((entry) => [entry.id, entry]));
  const byFile = new Map();
  for (const entry of added) {
    const { file } = entry.references[0];
    byFile.set(file, [...(byFile.get(file) ?? []), entry]);
  }
  let body = `${MARKER}\n## 📖 Decodie Analysis\n\n${added.length} new ${added.length === 1 ? 'entry' : 'entries'}.\n`;
  if (stale.length > 0) {
    body += '\n### ⚠ Stale entries\n\n';
    for (const entry of stale.slice(0, 50)) {
      body += `- **${inline(entry.title)}** (\`${entry.id}\`): ${entry.files.map((file) => `\`${file}\``).join(', ')}\n`;
    }
    body += '\nRun **decodie-verify** locally to re-check anchors and clear the flag.\n';
  }
  let left = 0;
  for (const [file, entries] of byFile) {
    let section = `\n<details>\n<summary><code>${inline(file)}</code> (${entries.length})</summary>\n`;
    for (const entry of entries) {
      const content = contents.get(entry.id);
      const longest = Math.max(2, ...(content.code_snippet.match(/`+/g) ?? []).map((ticks) => ticks.length));
      const fence = '`'.repeat(longest + 1);
      section += `\n#### ${inline(entry.title)}\n\n*${entry.experience_level} · ${entry.decision_type}*\n\n`;
      section += `${fence}\n${content.code_snippet}\n${fence}\n\n${text(content.explanation)}\n\n`;
      section += `**Key concepts:** ${content.key_concepts.map(inline).join(', ')}\n`;
    }
    section += '\n</details>\n';
    if (body.length + section.length > MAX_COMMENT) left += entries.length;
    else body += section;
  }
  if (left > 0) body += `\n${left} more in \`.decodie/\`: too long to show here.\n`;
  return body + FOOTER;
}
