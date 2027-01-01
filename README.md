<p align="center"><img src="assets/decodie-logo.png" alt="Decodie" width="200"></p>

# Decodie GitHub Action

Automatically analyze changed files in pull requests and generate [Decodie](https://decodie.owenbush.dev) learning entries using the same [Decodie skill](https://github.com/owenbush/decodie-skill) that powers Claude Code, Cursor, Gemini CLI, and the VSCode extension.

Runs the Decodie skill with [OpenCode](https://opencode.ai), so you can use models from Anthropic, OpenAI, Google, Mistral, xAI, DeepSeek and others.

## Quick Start

```yaml
name: Decodie
on:
  pull_request:
    types: [opened, synchronize]

jobs:
  analyze:
    if: "!contains(github.event.pull_request.labels.*.name, 'skip-decodie')"
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
    steps:
      - uses: actions/checkout@v4
        with:
          ref: ${{ github.head_ref }}
          fetch-depth: 0 # needed to flag stale entries
      - uses: owenbush/decodie-github-action@v2
        with:
          model: anthropic/claude-sonnet-5-5
          api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

## What It Does

1. **Finds the changed files** and applies your filters
2. **Runs the [Decodie skill](https://github.com/owenbush/decodie-skill)** with OpenCode and the model you chose
3. **Generates structured entries** — patterns, decisions, rationale, code snippets, key concepts
4. **Flags stale entries** — existing entries whose referenced files were touched in the PR get marked `stale: true` so the VSCode extension and web UI can surface them
5. **Commits entries to `.decodie/`** in the PR branch for use with the VSCode extension and web UI
6. **Posts a PR comment** summarizing the analysis (and any newly-stale entries) with collapsible sections per file

Entries use the same skill and format as any other agent with the skill installed. Quality depends on the model you choose.

## Inputs

| Input | Description | Default |
|-------|-------------|---------|
| `model` | Model to use, as `provider/model` | required |
| `api-key` | API key for that provider | required |
| `base-url` | Base URL of an OpenAI-compatible API, for providers OpenCode does not know about | `""` |
| `mode` | Analysis mode: `selective` or `exhaustive` | `selective` |
| `files` | Comma-separated files or folders to analyze instead of the files changed in the PR | `""` |
| `max-files` | Maximum number of files to analyze (0 for no limit) | `10` |
| `include` | Comma-separated glob patterns for files to include | `""` |
| `exclude` | Comma-separated glob patterns for files to exclude | `""` |
| `comment` | Whether to post a PR comment with the analysis summary | `true` |
| `commit` | Whether to commit generated entries to `.decodie/` in the PR branch | `true` |
| `flag-stale` | Whether to flag existing entries as stale when their referenced files change in this PR | `true` |
| `github-token` | GitHub token with repo and pull request permissions | `${{ github.token }}` |

### Models

`model` is `provider/model`. The provider names are the ones [OpenCode uses](https://opencode.ai/docs/providers), for example `anthropic`, `openai`, `google`, `mistral`, `xai`, `deepseek` and `openrouter`. Store the provider's API key as a GitHub repository secret, and set a spending limit on it if your provider allows that.

For anything else with an OpenAI-compatible API, set `base-url` and choose any provider name:

```yaml
- uses: owenbush/decodie-github-action@v2
  with:
    model: cloudflare/@cf/zai-org/glm-5.3
    base-url: https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1
    api-key: ${{ secrets.CLOUDFLARE_API_TOKEN }}
```

### Moving from v1

v1 only supports Claude and stays available. To move to v2, replace `anthropic-api-key` with `api-key`, and add the provider to `model` (`claude-sonnet-5-5` becomes `anthropic/claude-sonnet-5-5`). v2 does not support Claude subscription tokens (`claude-code-oauth-token`), so stay on v1 if you use one.

## Usage Examples

### Basic

```yaml
- uses: actions/checkout@v4
  with:
    ref: ${{ github.head_ref }}
- uses: owenbush/decodie-github-action@v2
  with:
    model: anthropic/claude-sonnet-5-5
    api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

### With File Filtering

```yaml
- uses: owenbush/decodie-github-action@v2
  with:
    model: anthropic/claude-sonnet-5-5
    api-key: ${{ secrets.ANTHROPIC_API_KEY }}
    include: "src/**/*.ts,lib/**/*.ts"
    exclude: "**/*.test.ts,**/*.spec.ts"
    max-files: 5
```

### Comment Only (no commit)

```yaml
- uses: owenbush/decodie-github-action@v2
  with:
    model: anthropic/claude-sonnet-5-5
    api-key: ${{ secrets.ANTHROPIC_API_KEY }}
    commit: 'false'
```

### Commit Only (no comment)

```yaml
- uses: owenbush/decodie-github-action@v2
  with:
    model: anthropic/claude-sonnet-5-5
    api-key: ${{ secrets.ANTHROPIC_API_KEY }}
    comment: 'false'
```

### Exhaustive Mode

```yaml
- uses: owenbush/decodie-github-action@v2
  with:
    model: anthropic/claude-sonnet-5-5
    api-key: ${{ secrets.ANTHROPIC_API_KEY }}
    mode: exhaustive
    max-files: 3
```

### Disable stale-flagging

`flag-stale` is enabled by default. To skip it (for example, on repos that don't yet have a baseline of verified entries):

```yaml
- uses: owenbush/decodie-github-action@v2
  with:
    model: anthropic/claude-sonnet-5-5
    api-key: ${{ secrets.ANTHROPIC_API_KEY }}
    flag-stale: 'false'
```

### Skip analysis for specific PRs

Add a label condition to your workflow so contributors can bypass analysis on a per-PR basis by adding a `skip-decodie` label:

```yaml
jobs:
  analyze:
    if: "!contains(github.event.pull_request.labels.*.name, 'skip-decodie')"
    runs-on: ubuntu-latest
    # ...
```

This is useful for dependency bumps, documentation-only changes, or any PR where analysis would be noise. Add the `skip-decodie` label before the PR is opened (or re-push after adding it) to prevent the workflow from running.

## Configuration

### File Filtering

By default, the Decodie skill skips binaries, lock files, vendor directories, and other non-source files. Use `include` and `exclude` to further control which files are analyzed. Both accept comma-separated glob patterns.

### Cost Control

Each analyzed file makes model API calls. To keep costs predictable:

- Use `max-files` to cap the number of files per PR (default: 10)
- Use `include` to limit analysis to specific directories
- Use `selective` mode (the default) which generates 3-5 entries per file
- `exhaustive` mode documents every meaningful pattern and costs more

### Permissions

The workflow needs these permissions:

```yaml
permissions:
  contents: write       # To commit .decodie/ entries
  pull-requests: write  # To post PR comments
```

Use `actions/checkout` with `ref: ${{ github.head_ref }}` so commits go to the PR branch.

### Checks on Decodie's commits

Decodie's commit becomes the last commit on the PR. GitHub holds workflows for commits pushed with the default token until someone with write access selects **Approve workflows to run** on the PR. This matters if your branch protection requires checks to pass.

To run them without approval, give `actions/checkout` a `token` from a GitHub App or a personal access token, or set `commit: 'false'`. Decodie does not analyze its own commits again.

### Security

The model reads code from the pull request, which could contain text that tries to manipulate it. To limit what that can do:

- The model has no shell or web tools and is never given the GitHub token. It can read files and write only the new Decodie entries.
- It works in a copy of the repository without `.git`, symbolic links or `.env` files.
- OpenCode config, plugins and agent instructions in the repository are ignored.
- OpenCode and the Decodie skill are pinned to fixed versions in `scripts/install.sh`.
- Entries are checked before anything is committed, and existing entries cannot be changed by the model.

A malicious pull request can still produce misleading entries, so review them like any other change. Use this action with `pull_request`, not `pull_request_target`.

## How It Works

1. `scripts/prepare.mjs` finds the changed files, flags stale entries and makes the copy the model works in
2. `scripts/analyze.mjs` runs OpenCode with the `decodie-analyze` skill
3. `scripts/publish.mjs` checks the new entries, fills in anchor hashes, commits them and posts the comment

The `reply` folder is a second action that answers comments with explanations and overviews. It is made for [decodie-github-bot](https://github.com/owenbush/decodie-github-bot), which checks who is asking first.

## The Decodie Ecosystem

| Project | Description |
|---------|-------------|
| [decodie-skill](https://github.com/owenbush/decodie-skill) | Agent skill for real-time and retroactive code documentation (70+ agents) |
| [decodie-ui](https://github.com/owenbush/decodie-ui) | Web-based browser with lessons, progress tracking, and Q&A |
| [decodie-vscode](https://marketplace.visualstudio.com/items?itemName=owenbush.decodie-vscode) | VSCode extension for browsing entries in your editor |
| [decodie-ddev](https://github.com/owenbush/decodie-ddev) | DDEV add-on for local development |
| [decodie-github-bot](https://github.com/owenbush/decodie-github-bot) | Interactive bot for on-demand analysis and explanations in PR comments |
| [decodie-core](https://github.com/owenbush/decodie-core) | Shared data layer (types, parser, reference resolver) |
| [decodie.owenbush.dev](https://decodie.owenbush.dev) | Project homepage |

## License

MIT
