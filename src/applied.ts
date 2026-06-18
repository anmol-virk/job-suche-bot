// ============================================================
// applied.ts — CLI for marking a job as applied
// ============================================================
// Usage:
//   pnpm applied <source> <id>
//   pnpm applied arbeitnow frontend-engineer-yendou-123
//   pnpm applied remoteok 8472913
//
// Looks up the job in the live source feed, captures its URL,
// and saves to applied.json with today's date.
// Hard-fails if the id is not present in the live feed.

import { readFileSync, writeFileSync, existsSync } from "node:fs";

const APPLIED_FILE = "applied.json";

type JobSource = "arbeitnow" | "remoteok";

type AppliedEntry = {
  source: JobSource;
  id: string;
  url: string;
  applied_at: string;
};

type AppliedStore = {
  applied: AppliedEntry[];
};

// --- Parse arguments ---
const args = process.argv.slice(2);
if (args.length !== 2) {
  console.error("Usage: pnpm applied <source> <id>");
  console.error("Example: pnpm applied arbeitnow frontend-engineer-yendou-123");
  process.exit(1);
}

const [source, id] = args as [string, string];

const validSources: JobSource[] = ["arbeitnow", "remoteok"];
if (!validSources.includes(source as JobSource)) {
  console.error(`Invalid source: ${source}`);
  console.error(`Must be one of: ${validSources.join(", ")}`);
  process.exit(1);
}

// --- Look up the job's URL in the live feed ---
// We do a fresh fetch per source so we always have the latest data.
// This is a deliberate cost (one extra API call) bought for data accuracy.

async function lookupUrl(source: JobSource, id: string): Promise<string> {
  if (source === "arbeitnow") {
    const response = await fetch("https://www.arbeitnow.com/api/job-board-api");
    if (!response.ok) {
      throw new Error(`Arbeitnow HTTP error: ${response.status}`);
    }
    const json = (await response.json()) as {
      data: Array<{ slug: string; url: string }>;
    };
    const match = json.data.find((j) => j.slug === id);
    if (!match) {
      throw new Error(`Job not found on arbeitnow: ${id}`);
    }
    return match.url;
  }

  if (source === "remoteok") {
    const response = await fetch("https://remoteok.com/api", {
      headers: { "User-Agent": "job-hunt-bot (personal use)" },
    });
    if (!response.ok) {
      throw new Error(`RemoteOK HTTP error: ${response.status}`);
    }
    const json = (await response.json()) as unknown[];
    const rawJobs = json.slice(1) as Array<{
      id: string | number;
      url: string;
      apply_url?: string;
    }>;
    const match = rawJobs.find((j) => String(j.id) === id);
    if (!match) {
      throw new Error(`Job not found on remoteok: ${id}`);
    }
    return match.apply_url ?? match.url;
  }

  // Unreachable due to validSources check above, but TS needs it.
  throw new Error(`Unsupported source: ${source}`);
}

// --- Load existing store (or initialize) ---
function loadStore(): AppliedStore {
  if (!existsSync(APPLIED_FILE)) return { applied: [] };
  try {
    const parsed = JSON.parse(
      readFileSync(APPLIED_FILE, "utf-8"),
    ) as AppliedStore;
    if (!parsed || !Array.isArray(parsed.applied)) return { applied: [] };
    return parsed;
  } catch {
    return { applied: [] };
  }
}

// --- Main ---
const store = loadStore();

// Duplicate check before any network call — cheap, fail-fast.
if (store.applied.some((e) => e.source === source && e.id === id)) {
  console.log(`Already marked as applied: ${source} / ${id}`);
  process.exit(0);
}

// Network lookup with hard-fail on missing.
console.log(`Looking up ${source} / ${id}...`);
let url: string;
try {
  url = await lookupUrl(source as JobSource, id);
} catch (err) {
  console.error(`❌ ${err instanceof Error ? err.message : err}`);
  console.error("Job not added. Verify the source and id and try again.");
  process.exit(1);
}

// Add and save.
const today = new Date().toISOString().slice(0, 10);
const entry: AppliedEntry = {
  source: source as JobSource,
  id,
  url,
  applied_at: today,
};
store.applied.push(entry);

writeFileSync(APPLIED_FILE, JSON.stringify(store, null, 2), "utf-8");
console.log(`✅ Marked as applied: ${source} / ${id} (${today})`);
console.log(`   URL: ${url}`);
console.log(`   Total applied: ${store.applied.length}`);
