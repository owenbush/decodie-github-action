import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { copyPath } from './lib.mjs';

const { MODEL, DECODIE_API_KEY, BASE_URL, RUNNER_TEMP, PATH, HOME } = process.env;

const allow = (action, resource) => ({ action, resource, effect: 'allow' });
const deny = (action, resource) => ({ action, resource, effect: 'deny' });

/** OpenCode keeps retrying when the account has no quota left, which cannot succeed. */
const OUT_OF_QUOTA = /retrying \(attempt \d+\).*(quota|allocation|billing|credit|insufficient|spending limit)/i;

/**
 * Returns a function that sends a message to the model. The model works in the copy of the repository
 * and can only use one skill, read files and edit the given files. All calls together get 30 minutes.
 */
export function createModel({ skill, edit }) {
  const slash = (MODEL ?? '').indexOf('/');
  if (slash < 1) throw new Error('model must look like provider/model');
  if (!DECODIE_API_KEY) throw new Error('api-key is empty');
  const skills = join(RUNNER_TEMP, 'decodie-skill', 'skills');
  const config = {
    skills: [skills],
    // The last matching rule wins: block everything, then allow what the skill needs.
    permissions: [
      deny('*', '*'),
      allow('read', '*'),
      allow('glob', '*'),
      allow('grep', '*'),
      allow('skill', skill),
      allow('external_directory', `${skills}/*`),
      ...edit.map((file) => allow('edit', file)),
    ],
    providers: {
      [MODEL.slice(0, slash)]: {
        settings: { apiKey: '{env:DECODIE_API_KEY}', ...(BASE_URL && { baseURL: BASE_URL }) },
        ...(BASE_URL && {
          package: '@opencode/ai/providers/openai-compatible',
          models: { [MODEL.slice(slash + 1)]: {} },
        }),
      },
    },
  };
  const deadline = Date.now() + 30 * 60 * 1000;

  return (message, ...flags) => new Promise((resolve, reject) => {
    const child = spawn(
      join(RUNNER_TEMP, 'opencode', 'bin', 'opencode'),
      ['run', '--standalone', ...flags, '--model', MODEL, message],
      {
        cwd: copyPath(),
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: Math.max(1, deadline - Date.now()),
        env: {
          PATH,
          HOME,
          DECODIE_API_KEY,
          OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
          // Stops a pull request from supplying its own OpenCode config, plugins or instructions.
          OPENCODE_DISABLE_PROJECT_CONFIG: '1',
          OPENCODE_DISABLE_CLAUDE_CODE: '1',
          OPENCODE_DISABLE_AUTOUPDATE: '1',
        },
      },
    );
    let outOfQuota = false;
    for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      let line = '';
      from.setEncoding('utf8').on('data', (data) => {
        to.write(data);
        const lines = (line + data).split('\n');
        line = lines.at(-1);
        if (!outOfQuota && lines.some((item) => OUT_OF_QUOTA.test(item))) {
          outOfQuota = true;
          child.kill();
        }
      });
    }
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (outOfQuota) reject(new Error('The model provider says the account has no quota or credit left. See the message above.'));
      else if (signal) reject(new Error(`OpenCode was stopped (${signal}). The time limit is 30 minutes.`));
      else if (code !== 0) reject(new Error(`OpenCode failed with exit code ${code}`));
      else resolve();
    });
  });
}

/** Sends the message, then gives the model one chance to fix the problems that check() finds. */
export async function ask(model, message, check) {
  await model(message);
  const problems = check();
  if (problems.length === 0) return;
  const list = problems.map((problem) => `\n- ${problem}`).join('');
  console.log(`Asking the model to fix ${problems.length} problem(s):${list}`);
  await model(`What you wrote has these problems. Fix them in the same file or files:${list}`, '--continue');
}
