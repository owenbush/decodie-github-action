import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FOOTER, copyPath, inline, isTextList, readJson, text } from './lib.mjs';

export const REPLY = '.decodie/reply.md';
export const OVERVIEW = '.decodie/overview.json';
export const DIFF = '.decodie/pull-request.diff';
export const request = () => JSON.parse(process.env.REQUEST);

const MAX_REPLY = 60_000;
const isText = (value) => typeof value === 'string' && value.trim() !== '';

/** Reads and checks what the model wrote in its copy. */
export function readReply(command) {
  const file = command === 'overview' ? OVERVIEW : REPLY;
  const path = join(copyPath(), file);
  if (!existsSync(path)) return { problems: [`${file} is missing`] };
  if (command !== 'overview') {
    const reply = readFileSync(path, 'utf8').trim();
    if (!reply) return { problems: [`${file} is empty`] };
    return { reply, problems: reply.length > MAX_REPLY ? [`${file} is longer than ${MAX_REPLY} characters`] : [] };
  }
  let overview;
  try {
    overview = readJson(path);
  } catch (error) {
    return { problems: [`${file} is not valid JSON: ${error.message}`] };
  }
  const problems = ['title', 'purpose', 'structure'].filter((key) => !isText(overview?.[key])).map((key) => `${key} should be text`);
  if (!isTextList(overview?.topics) || !overview.topics.every((topic) => /^[a-z][a-z0-9-]*$/.test(topic))) {
    problems.push('topics should be a list of lowercase kebab-case tags');
  }
  for (const key of ['entry_points', 'dependencies']) {
    if (!isTextList(overview?.[key])) problems.push(`${key} should be a list of text, which can be empty`);
  }
  if (JSON.stringify(overview).length > MAX_REPLY) problems.push(`${file} is longer than ${MAX_REPLY} characters`);
  return { overview, problems };
}

/** Mentions inside code do not notify anyone, so code is left as it is. */
const outsideCode = (value) =>
  value.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((part, i) => (i % 2 ? part : text(part))).join('');

export const renderReply = (command, reply) =>
  `## 📖 Decodie${command === 'explain' ? ' Explanation' : ''}\n\n${outsideCode(reply)}\n${FOOTER}`;

export function renderOverview(overview, updated) {
  const list = (title, items) => (items.length > 0 ? `\n**${title}**\n\n${items.map((item) => `- ${outsideCode(item)}`).join('\n')}\n` : '');
  return `## 📖 Decodie Overview\n\n### ${inline(overview.title)}\n\n**Purpose**\n\n${outsideCode(overview.purpose)}\n\n`
    + `**Structure**\n\n${outsideCode(overview.structure)}\n`
    + list('Entry points', overview.entry_points) + list('Dependencies', overview.dependencies)
    + `${updated ? '\nThis replaces the earlier overview.\n' : ''}${FOOTER}`;
}
