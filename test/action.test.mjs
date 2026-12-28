// Runs the real scripts against a temporary repository, with stand-ins for gh and OpenCode.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, test } from 'node:test';
import { MARKER, anchorHash } from '../scripts/lib.mjs';

const scripts = join(import.meta.dirname, '..', 'scripts');
const folders = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true })));

const executable = (path, body) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `#!/usr/bin/env node\n${body}`);
  chmodSync(path, 0o755);
};

function setup({ files = { 'src/add.ts': 'export const add = 1;\n' }, links = {}, changed, fork = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'decodie-'));
  folders.push(root);
  const repo = join(root, 'repo');
  const temp = join(root, 'temp');
  mkdirSync(repo);
  mkdirSync(temp);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, encoding: 'utf8' }).trim();
  execFileSync('git', ['init', '-q', '--bare', join(root, 'origin.git')]);
  git('init', '-q', '-b', 'feature');
  git('remote', 'add', 'origin', join(root, 'origin.git'));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), content);
  }
  for (const [file, target] of Object.entries(links)) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    symlinkSync(target, join(repo, file));
  }
  git('add', '-A');
  git('commit', '-qm', 'first');
  git('push', '-q', 'origin', 'feature');

  changed ??= [...Object.keys(files), ...Object.keys(links)].map((filename) => ({ filename, status: 'added', changes: 1 }));
  writeFileSync(join(root, 'changed'), changed.map((file) => JSON.stringify(file)).join('\n'));
  executable(join(root, 'bin/gh'), `
const fs = require('node:fs'); const args = process.argv.slice(2); const root = ${JSON.stringify(root)};
if (args.some((arg) => arg.includes('/files?'))) console.log(fs.readFileSync(root + '/changed', 'utf8'));
else if (args.includes('--method')) fs.appendFileSync(root + '/comments', JSON.stringify({ args, body: JSON.parse(fs.readFileSync(0, 'utf8')).body }) + '\\n');
else if (fs.existsSync(root + '/comments')) console.log('42');
`);
  const event = join(root, 'event.json');
  writeFileSync(event, JSON.stringify({ pull_request: { number: 7, head: { ref: 'feature', repo: { full_name: fork ? 'someone/repo' : 'o/repo' } } } }));
  const env = {
    PATH: `${join(root, 'bin')}:${process.env.PATH}`, HOME: root, RUNNER_TEMP: temp, GITHUB_EVENT_PATH: event,
    GITHUB_REPOSITORY: 'o/repo', GITHUB_SHA: 'merge', GH_TOKEN: 'gh-secret', FLAG_STALE: 'true', COMMENT: 'true',
    COMMIT: 'true', MODEL: 'acme/m', DECODIE_API_KEY: 'key', MODE: 'selective', MAX_FILES: '10',
  };
  const step = (name, extra = {}) => spawnSync(process.execPath, [join(scripts, `${name}.mjs`)], { cwd: repo, env: { ...env, ...extra }, encoding: 'utf8' });
  const ok = (name, extra) => {
    const result = step(name, extra);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const state = () => JSON.parse(readFileSync(join(temp, 'decodie-state.json'), 'utf8'));
  const comments = () => (existsSync(join(root, 'comments')) ? readFileSync(join(root, 'comments'), 'utf8').trim().split('\n').map(JSON.parse) : []);
  /** Writes what a model would write. */
  const model = (change = () => {}) => {
    const { sessionId } = state();
    const copy = join(temp, 'decodie-copy');
    const index = JSON.parse(readFileSync(join(copy, '.decodie/index.json'), 'utf8'));
    const entry = {
      id: 'entry-1700000000-ab12', title: 'Adding @someone', experience_level: 'foundational', topics: ['math'],
      decision_type: 'pattern', session_id: sessionId, timestamp: '2026-01-01T00:00:00Z', lifecycle: 'active',
      references: [{ file: 'src/add.ts', anchor: 'export const add', anchor_hash: '00000000' }],
      external_docs: [], cross_references: [], content_file: `sessions/${sessionId}.json`, superseded_by: null,
    };
    const session = {
      session_id: sessionId, timestamp_start: '2026-01-01T00:00:00Z', timestamp_end: '2026-01-01T00:00:00Z', summary: 's',
      entries: [{ id: entry.id, title: entry.title, code_snippet: '```\ncode', explanation: 'why', alternatives_considered: 'none', key_concepts: ['sum'] }],
    };
    index.entries.unshift(entry);
    change({ index, entry, session });
    writeFileSync(join(copy, '.decodie/index.json'), JSON.stringify(index));
    writeFileSync(join(copy, `.decodie/sessions/${sessionId}.json`), JSON.stringify(session));
    return sessionId;
  };
  return { root, repo, temp, git, step, ok, state, comments, model };
}

const oldEntry = (extra) => ({ id: 'entry-1600000000-aaaa', title: 'Old', timestamp: '2025-01-01T00:00:00Z', references: [], ...extra });
const indexWith = (entry) => JSON.stringify({ version: '1.0', project: 'repo', entries: [entry] });

test('commits valid entries to the pull request branch and comments once', () => {
  const t = setup();
  t.ok('prepare');
  const id = t.model();
  t.ok('publish');
  assert.equal(t.git('show', '--name-only', '--format=%an', 'origin/feature'), `github-actions[bot]\n\n.decodie/index.json\n.decodie/sessions/${id}.json`);
  const index = JSON.parse(t.git('show', 'origin/feature:.decodie/index.json'));
  assert.equal(index.entries[0].references[0].anchor_hash, anchorHash('export const add'));
  const [comment] = t.comments();
  assert.ok(comment.body.startsWith(MARKER));
  assert.ok(comment.args.includes('POST'));
  assert.ok(!comment.body.includes('@someone'), 'must not notify people');
  assert.ok(comment.body.includes('````\n```\ncode\n````'), 'the snippet cannot close its own code block');

  t.ok('prepare');
  assert.equal(t.state().sessionId, id.replace('-001', '-002'));
  t.model(({ entry, session }) => { entry.id = session.entries[0].id = 'entry-1700000001-ab12'; });
  t.ok('publish');
  assert.ok(t.comments()[1].args.includes('PATCH'), 'the second run updates the first comment');
});

test('publishes nothing when an entry is invalid', () => {
  const t = setup();
  t.ok('prepare');
  t.model(({ entry }) => { entry.experience_level = 'expert'; });
  const result = t.step('publish');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid experience_level/);
  assert.equal(t.git('log', '--format=%s', 'origin/feature'), 'first');
  assert.equal(t.comments().length, 0);
});

test('checks formats that models get wrong', () => {
  const cases = [
    [({ session }) => { session.summary = { files: 1 }; }, /summary should be text/],
    [({ entry }) => { entry.external_docs = ['https://php.net']; }, /external_docs should be/],
    [({ entry }) => { entry.references = ['src/add.ts']; }, /references should be/],
    [({ entry }) => { entry.references[0].anchor = 'made up'; }, /not in src\/add.ts: made up/],
    [({ entry }) => { entry.references[0].file = '/etc/hosts'; }, /not in \/etc\/hosts/],
    [({ session }) => { session.entries[0].alternatives_considered = ['a']; }, /alternatives_considered should be text/],
  ];
  const t = setup();
  t.ok('prepare');
  for (const [change, message] of cases) {
    rmSync(join(t.temp, 'decodie-copy/.decodie/index.json'));
    writeFileSync(join(t.temp, 'decodie-copy/.decodie/index.json'), JSON.stringify({ version: '1.0', project: 'repo', entries: [] }));
    t.model(change);
    const result = t.step('publish');
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
});

test('asks the model once to fix invalid entries', () => {
  const t = setup();
  t.ok('prepare');
  const log = join(t.root, 'calls');
  executable(join(t.temp, 'opencode/bin/opencode'), `require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');`);
  t.model(({ session }) => { session.summary = 1; });
  t.ok('analyze');
  const calls = readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(calls.length, 2);
  assert.ok(calls[1].includes('--continue'));
  assert.match(calls[1].at(-1), /summary should be text/);

  rmSync(log);
  t.ok('prepare');
  t.model();
  t.ok('analyze');
  assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 1);
});

test('puts back existing entries that the model changed or removed', () => {
  const t = setup({ files: { 'src/add.ts': 'export const add = 1;', '.decodie/index.json': indexWith(oldEntry()) } });
  t.ok('prepare');
  t.model(({ index }) => { index.entries.pop(); index.project = 'changed'; });
  t.ok('publish');
  const index = JSON.parse(t.git('show', 'origin/feature:.decodie/index.json'));
  assert.deepEqual(index.entries.map((entry) => entry.title), ['Adding @someone', 'Old']);
  assert.equal(index.project, 'repo');
});

test('the model works in a copy without git data, links or .env files', () => {
  const t = setup({ files: { 'src/add.ts': '1', '.env': 'secret', 'app/.env.local': 'secret' }, links: { 'src/link.ts': '/etc/passwd' } });
  t.ok('prepare');
  assert.deepEqual(readdirSync(join(t.temp, 'decodie-copy')).sort(), ['.decodie', 'src']);
  assert.deepEqual(readdirSync(join(t.temp, 'decodie-copy/src')), ['add.ts']);
  assert.ok(!t.state().files.includes('src/link.ts'));
});

test('the model gets no GitHub token and no project config', () => {
  const t = setup();
  t.ok('prepare');
  executable(join(t.temp, 'opencode/bin/opencode'), 'console.log(JSON.stringify({ env: process.env, cwd: process.cwd() }));');
  const { env, cwd } = JSON.parse(t.ok('analyze'));
  assert.ok(!JSON.stringify(env).includes('gh-secret'));
  assert.ok(cwd.endsWith('decodie-copy'));
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG, '1');
  assert.deepEqual(JSON.parse(env.OPENCODE_CONFIG_CONTENT).permissions[0], { action: '*', resource: '*', effect: 'deny' });
});

test('refuses links in place of the .decodie files', () => {
  for (const link of ['.decodie', '.decodie/index.json', '.decodie/sessions']) {
    const t = setup({ links: { [link]: '/tmp/decodie-missing' } });
    const result = t.step('prepare');
    assert.equal(result.status, 1, link);
    assert.match(result.stderr, /symbolic link/);
  }
});

test('filters, orders and limits the files', () => {
  const file = (filename, changes, status = 'modified') => ({ filename, changes, status });
  const files = Object.fromEntries(['src/a.ts', 'src/b.ts', 'src/deep/c.ts', 'src/a.test.ts', 'lib/d.ts', 'package-lock.json'].map((name) => [name, '1']));
  const changed = [file('src/a.ts', 1), file('src/b.ts', 5), file('src/deep/c.ts', 9), file('src/a.test.ts', 20), file('lib/d.ts', 30), file('package-lock.json', 99), file('src/gone.ts', 99, 'removed')];
  const t = setup({ files, changed });
  t.ok('prepare', { INCLUDE: 'src/**/*.ts', EXCLUDE: '**/*.test.ts', MAX_FILES: '2' });
  assert.deepEqual(t.state().files, ['src/deep/c.ts', 'src/b.ts']);
  t.ok('prepare', { MAX_FILES: '0' });
  assert.deepEqual(t.state().files, ['lib/d.ts', 'src/a.test.ts', 'src/deep/c.ts', 'src/b.ts', 'src/a.ts']);
});

test('flags entries whose files changed since they were verified', () => {
  const t = setup();
  const sha = t.git('rev-parse', 'HEAD');
  const entries = [
    oldEntry({ verified_sha: sha, sources: ['src/add.ts'] }),
    oldEntry({ id: 'entry-1600000000-bbbb', verified_sha: sha, sources: ['other.ts'] }),
    oldEntry({ id: 'entry-1600000000-cccc', sources: ['src/add.ts'] }),
  ];
  mkdirSync(join(t.repo, '.decodie'));
  writeFileSync(join(t.repo, '.decodie/index.json'), JSON.stringify({ version: '1.0', project: 'repo', entries }));
  writeFileSync(join(t.repo, 'src/add.ts'), '2');
  t.git('add', '-A');
  t.git('commit', '-qm', 'second');
  t.ok('prepare', { INCLUDE: 'nothing' });
  assert.deepEqual(t.state().stale.map((entry) => entry.id), ['entry-1600000000-aaaa']);
  t.ok('publish');
  assert.deepEqual(JSON.parse(t.git('show', 'origin/feature:.decodie/index.json')).entries.map((entry) => entry.stale), [true, undefined, undefined]);
  assert.match(t.comments()[0].body, /Stale entries/);
});

test('does not commit for forks, or from the merge commit', () => {
  const fork = setup({ fork: true });
  fork.ok('prepare');
  fork.model();
  assert.match(fork.ok('publish', { COMMENT: 'false' }), /comes from a fork/);
  assert.equal(fork.git('log', '--format=%s', 'origin/feature'), 'first');

  const merge = setup();
  merge.ok('prepare');
  merge.model();
  const result = merge.step('publish', { GITHUB_SHA: merge.git('rev-parse', 'HEAD') });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /head_ref/);
});
