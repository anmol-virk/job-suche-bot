// ============================================================
// applied.ts — CLI for marking a job as applied
// ============================================================
// Usage:
//   pnpm applied <source> <id>
//   pnpm applied arbeitnow frontend-engineer-yendou-123
//   pnpm applied remoteok 8472913
//
// Adds an entry to applied.json with today's date.
// Skips silently if the entry is already present.

import { readFileSync, writeFileSync, existsSync } from "node:fs";

const APPLIED_FILE = "applied.json";

type JobSource = "arbeitnow" | "remoteok";

type AppliedEntry = {
  source: JobSource;
  id: string;
  applied_at: string;
};

type AppliedStore = {
  applied: AppliedEntry[];
};

// --- Parse arguments ---
// process.argv = [node, script-path, ...user-args]
// We slice off the first two to get just the user-provided arguments.
const args = process.argv.slice(2);
if (args.length !== 2) {
  console.error("Usage: pnpm applied <source> <id>");
  console.error("Example: pnpm applied arbeitnow frontend-engineer-yendou-123");
  process.exit(1);
}

const [source, id] = args as [string, string];

// --- Validate source ---
const validSources: JobSource[] = ["arbeitnow", "remoteok"];
if (!validSources.includes(source as JobSource)) {
  console.error(`Invalid source: ${source}`);
  console.error(`Must be one of: ${validSources.join(", ")}`);
  process.exit(1);
}

// --- Load existing store (or initialize) ---
let store: AppliedStore;
if (existsSync(APPLIED_FILE)) {
  try {
    store = JSON.parse(readFileSync(APPLIED_FILE, "utf-8")) as AppliedStore;
    if (!store || !Array.isArray(store.applied)) {
      store = { applied: [] };
    }
  } catch {
    store = { applied: [] };
  }
} else {
  store = { applied: [] };
}

// --- Check for duplicate ---
const alreadyApplied = store.applied.some(
  (e) => e.source === source && e.id === id,
);
if (alreadyApplied) {
  console.log(`Already marked as applied: ${source} / ${id}`);
  process.exit(0);
}

// --- Add the entry ---
const today = new Date().toISOString().slice(0, 10);
const newEntry: AppliedEntry = {
  source: source as JobSource,
  id,
  applied_at: today,
};
store.applied.push(newEntry);

// --- Save ---
writeFileSync(APPLIED_FILE, JSON.stringify(store, null, 2), "utf-8");
console.log(`✅ Marked as applied: ${source} / ${id} (${today})`);
console.log(`   Total applied: ${store.applied.length}`);
