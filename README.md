# job-hunt-bot

A daily-run CLI that fetches job listings from multiple sources, filters out obvious non-matches, then uses Claude (Anthropic's LLM) to rank the survivors against your profile and produce a Markdown report.

## Why

Manually scrolling through job boards every day is noisy and exhausting. Most listings aren't relevant; the few that are get buried under sales jobs, senior roles, and internships. This script does the boring filtering automatically and surfaces only the ~10 listings worth a closer look, with a one-sentence rationale for each.

Built as a learning project to practice TypeScript, async API integration, and LLM-based tool design.

## How it works

A two-stage pipeline:

1. **Cheap keyword filter** — drops obvious non-matches (senior roles, internships, sales jobs) in microseconds via a hardcoded reject list. No API cost.
2. **LLM ranking** — sends the surviving jobs to Claude in batches of 20, asking for a 0–100 fit score and a one-sentence rationale per job. Structured JSON output with id-based merging back to the original listings.

Sources are integrated via per-source adapters that normalize raw API responses into a canonical `Job` shape. Adding a third source means writing one adapter file — the rest of the pipeline doesn't change.

## Setup

Requires Node 20+ and pnpm.

```bash
pnpm install
cp .env.example .env
# Add your ANTHROPIC_API_KEY to .env
```

Get a Claude API key at [console.anthropic.com](https://console.anthropic.com/).

## Usage

Fetch and rank today's jobs:

```bash
pnpm dev
```

Writes `jobs-YYYY-MM-DD.md` with the ranked listings.

Mark a job as applied (so it's filtered out of future runs):

```bash
pnpm applied <source> <job-id>
# e.g. pnpm applied arbeitnow software-engineer-berlin-66586
```

The CLI does a fresh fetch to verify the job exists and capture its URL for follow-up reference. Applied entries are persisted to a local `applied.json` (gitignored, since it's personal data).

## Sources

- [arbeitnow.com](https://www.arbeitnow.com/) — German + remote European listings
- [remoteok.com](https://remoteok.com/) — global remote tech listings

## Stack

TypeScript, Node 20, pnpm. Anthropic SDK for Claude API. mathjs in the agent companion project. No frontend framework.

## License

MIT