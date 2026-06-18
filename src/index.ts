import "dotenv/config";
import { writeFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";

// ============================================================
// Applied-jobs storage layer
// ============================================================
// We persist applied jobs to applied.json in the project root.
// Format:
//   { "applied": [{ "source": "...", "id": "...", "applied_at": "YYYY-MM-DD" }] }
//
// Why a dedicated storage layer (not just inline file reads)?
// - Single source of truth for the file path
// - Centralized error handling (missing file = empty list, not crash)
// - Easy to swap the backend later (e.g., to a SQLite file) without
//   touching the pipeline code.

import { readFileSync, existsSync } from "node:fs";

const APPLIED_FILE = "applied.json";

type AppliedEntry = {
  source: JobSource;
  id: string;
  url: string;
  applied_at: string; // ISO date string, YYYY-MM-DD
};

type AppliedStore = {
  applied: AppliedEntry[];
};

function loadApplied(): AppliedStore {
  // If the file doesn't exist yet (first run ever), return an empty store.
  // This is friendlier than crashing and means "no applied jobs yet."
  if (!existsSync(APPLIED_FILE)) {
    return { applied: [] };
  }

  try {
    const raw = readFileSync(APPLIED_FILE, "utf-8");
    const parsed = JSON.parse(raw) as AppliedStore;

    // Light validation — confirm shape before trusting it.
    if (!parsed || !Array.isArray(parsed.applied)) {
      console.warn(
        `Warning: ${APPLIED_FILE} has unexpected shape, treating as empty`,
      );
      return { applied: [] };
    }
    return parsed;
  } catch (err) {
    console.warn(
      `Warning: failed to read ${APPLIED_FILE}: ${err instanceof Error ? err.message : err}`,
    );
    return { applied: [] };
  }
}

function saveApplied(store: AppliedStore): void {
  // Pretty-print with 2-space indent so the file is human-readable / editable.
  writeFileSync(APPLIED_FILE, JSON.stringify(store, null, 2), "utf-8");
}

// Build a Set of "source|id" keys for fast O(1) lookup.
// We do this once at startup, not per-job, to keep filtering cheap.
function buildAppliedKeySet(store: AppliedStore): Set<string> {
  const set = new Set<string>();
  for (const entry of store.applied) {
    set.add(`${entry.source}|${entry.id}`);
  }
  return set;
}

const anthropic = new Anthropic();

type JobSource = "arbeitnow" | "remoteok";

type Job = {
  source: JobSource;
  id: string;
  title: string;
  company_name: string;
  location: string;
  remote: boolean;
  url: string;
  description: string; // HTML string
  job_types: string[]; // e.g. ["berufserfahren"] or ["werkstudent"]
  created_at: number; // Unix timestamp in seconds
};

const REJECT_JOB_TYPES = [
  "werkstudent",
  "studentenjob",
  "praktikum",
  "ausbildung",
  "berufserfahren",
  "freelance",
  "freiberuflich",
];

const REJECT_TITLE_KEYWORDS = [
  "senior",
  "sr.",
  "lead ",
  "principal",
  "staff",
  "architect",
  "test engineer",
  "qa engineer",
  "head of",
  "director",
  "vp ",
  "manager",
  "leiter", // German for "head/leader"
  "leitung", // German for "leadership"
  "geschäftsführer", // managing director
  "stellvertretender", // deputy (deputy-X is usually senior)

  // --- Wrong employment type ---
  "werkstudent",
  "werksstudent", // alt spelling seen in arbeitnow data
  "praktikant",
  "praktikum",
  "intern ", // trailing space avoids matching "International"
  "internship",
  "ausbildung",
  "auszubildende",
  "trainee",
  "minijob",
  "teilzeit",
  "aushilfe",
  "freelance",
  "freiberuflich",
  "selbstständig",

  // --- Non-tech roles (most common offenders from real arbeitnow data) ---
  "verkauf", // sales
  "vertrieb", // sales/distribution
  "marketing",
  "recruiting",
  "recruitment",
  "consultant", // most arbeitnow "consultant" roles are non-eng
  "consulting",
  "berater", // German for "consultant"
  "finance",
  "financial",
  "payroll",
  "buchhaltung", // accounting
  "operations",
  "hr ", // HR with trailing space to avoid matching "hrm"
  "personal", // German for "HR/personnel"
  "designer", // we want devs, not designers
  "grafik", // graphics
  "kommunikation", // communication
  "content",
  "editor",
  "redakteur", // editor
  "servicetechniker",
  "elektroingenieur",
  "elektroniker",
  "embedded", // unless you want embedded — say if you do
  "datenerfasser", // data entry
  "support specialist",
  "1st level",
  "2nd level",
  "gastgeber", // host
  "alltagsbegleitung", // caregiver
  "working student", // English werkstudent
  "elektronik", // hardware electronics
  "business analyst", // non-eng analyst
  "business intelligence",
  "solution expert", // usually sales-adjacent in DE
];

// ============================================================
// Filter function
// ============================================================

function isWrongSeniority(job: Job): boolean {
  // Normalize the title to lowercase so "Senior" / "SENIOR" / "senior" all match.
  const titleLower = job.title.toLowerCase();

  // Does any reject keyword appear anywhere in the title?
  // .some() returns true if at least one element passes the test.
  // .includes() returns true if the substring is found.
  const titleMatches = REJECT_TITLE_KEYWORDS.some((keyword) =>
    titleLower.includes(keyword),
  );

  // Does job_types contain any reject value?
  // We lowercase each job_type before comparing for the same reason.
  const typeMatches = job.job_types.some((type) =>
    REJECT_JOB_TYPES.includes(type.toLowerCase()),
  );

  // Reject if EITHER check matches.
  return titleMatches || typeMatches;
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ") // remove every <tag>
    .replace(/&nbsp;/g, " ") // common HTML entity for space
    .replace(/&amp;/g, "&") // common entity for &
    .replace(/&#x26;/g, "&") // arbeitnow's variant of &
    .replace(/\s+/g, " ") // collapse all whitespace runs to single space
    .trim(); // remove leading/trailing whitespace
}

const PROFILE = `
I am a junior frontend developer based in Bonn, Germany.

Stack: Vue 3, TypeScript, Vite, Tailwind CSS, modern frontend tooling.
Some exposure to: full-stack JavaScript (MERN), Playwright, Git.

Looking for: full-time junior frontend or full-stack developer roles.
Experience level: ~1 year (internship at unyt.org), entry-level.

Hard constraints:
- Must be eligible for someone with full work rights in Germany.
- No senior or 3+ years experience requirements.
- No part-time, Werkstudent, internship, or Ausbildung roles.
- Prefer remote (~70%), open to onsite (~30%) in Germany.

Languages: German (C1), English (fluent).
`.trim();

type Ranking = {
  id: string; // matches Job.id — used to merge back
  score: number; // 0-100 fit score
  why_this_fits: string; // one sentence
  language: string; // language requirement detected
  stack_match: string; // which stack items appear
  company_type: string; // product / service / consultancy / agency / unknown
};

// A Job merged with its Ranking — what we'll eventually display
type RankedJob = Job & Ranking;

// ============================================================
// Ranking with Claude
// ============================================================
// We chunk into batches because:
// 1. Larger prompts = higher chance of truncated/malformed responses
// 2. Smaller batches let Claude reason more carefully about each job
// 3. If one batch fails, we still get results from the others

const RANK_BATCH_SIZE = 20;

async function rankJobs(jobs: Job[]): Promise<Ranking[]> {
  const allRankings: Ranking[] = [];

  // Slice jobs into chunks of RANK_BATCH_SIZE.
  for (let i = 0; i < jobs.length; i += RANK_BATCH_SIZE) {
    const batch = jobs.slice(i, i + RANK_BATCH_SIZE);
    const batchNum = Math.floor(i / RANK_BATCH_SIZE) + 1;
    const totalBatches = Math.ceil(jobs.length / RANK_BATCH_SIZE);
    console.log(
      `  Ranking batch ${batchNum}/${totalBatches} (${batch.length} jobs)...`,
    );

    try {
      const rankings = await rankBatch(batch);
      allRankings.push(...rankings);
    } catch (err) {
      console.warn(
        `  Batch ${batchNum} failed: ${err instanceof Error ? err.message : err}`,
      );
      // Continue with other batches — partial results are better than none.
    }
  }

  return allRankings;
}

// Rank a single batch — extracted so the chunking logic stays clean.
async function rankBatch(jobs: Job[]): Promise<Ranking[]> {
  const jobSummaries = jobs.map((job) => ({
    id: job.id,
    title: job.title,
    company_name: job.company_name,
    location: job.location,
    remote: job.remote,
    description: stripHtml(job.description).slice(0, 1500),
  }));

  const prompt = `
You are helping rank job listings for a candidate.

CANDIDATE PROFILE:
${PROFILE}

JOB LISTINGS (JSON):
${JSON.stringify(jobSummaries, null, 2)}

Rank EACH job above. For every job, return an object with:
- "id": copy the id exactly from the input
- "score": integer 0-100 (overall fit for the candidate)
- "why_this_fits": ONE short sentence explaining the score
- "language": "German required" | "English ok" | "Bilingual" | "Unclear"
- "stack_match": comma-separated stack items from the description that match the candidate's stack (Vue, TypeScript, Vite, Tailwind, etc.) — or "None" if no overlap
- "company_type": "product" | "service" | "consultancy" | "agency" | "unknown"

Return ONLY a JSON array. No preamble, no markdown fences, no explanation outside the array.
Example shape:
[
  { "id": "...", "score": 85, "why_this_fits": "...", "language": "English ok", "stack_match": "Vue, TypeScript", "company_type": "product" }
]
`.trim();

  const response = await anthropic.messages.create({
    model: "claude-sonnet-4-5",
    max_tokens: 8000, // bumped from 4000 — plenty of headroom for 20 jobs
    messages: [{ role: "user", content: prompt }],
  });

  const firstBlock = response.content[0];
  if (!firstBlock || firstBlock.type !== "text") {
    throw new Error("Unexpected response shape from Claude");
  }

  const cleaned = firstBlock.text
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "");

  const parsed = JSON.parse(cleaned);
  if (!Array.isArray(parsed)) {
    throw new Error("Claude did not return a JSON array");
  }

  return parsed as Ranking[];
}

// ============================================================
// Fetch
// ============================================================

// Arbeitnow adapter
// Arbeitnow's raw shape — only the fields we actually consume.

type ArbeitnowJob = {
  slug: string;
  title: string;
  company_name: string;
  location: string;
  remote: boolean;
  url: string;
  description: string;
  job_types: string[];
  created_at: number;
};

async function fetchArbeitnow(): Promise<Job[]> {
  const response = await fetch("https://www.arbeitnow.com/api/job-board-api");
  if (!response.ok) {
    throw new Error(`Arbeitnow HTTP error: ${response.status}`);
  }
  const json = (await response.json()) as { data: ArbeitnowJob[] };

  // Adapter: map arbeitnow's shape to our canonical shape.
  return json.data.map((raw) => ({
    source: "arbeitnow" as const,
    id: raw.slug, // slug becomes our id
    title: raw.title,
    company_name: raw.company_name,
    location: raw.location,
    remote: raw.remote,
    url: raw.url,
    description: raw.description,
    job_types: raw.job_types,
    created_at: raw.created_at,
  }));
}

// ============================================================
// RemoteOK adapter
// ============================================================
// RemoteOK's API quirk: the response array's first element is metadata
// (legal disclaimer, link to RemoteOK), and elements [1..] are actual jobs.
// We skip index 0 with .slice(1).

type RemoteOKJob = {
  id: string | number; // sometimes string, sometimes number — we normalize
  position: string; // job title (called "position", not "title")
  company: string; // called "company", not "company_name"
  location?: string; // may be missing
  url: string;
  apply_url?: string; // alternative apply link
  description: string;
  tags?: string[]; // RemoteOK's tags are richer than arbeitnow's
  date: string; // ISO 8601 string — needs conversion
};

async function fetchRemoteOK(): Promise<Job[]> {
  // RemoteOK requires a User-Agent header or it returns 403.
  // This is a common API courtesy — identify yourself.
  const response = await fetch("https://remoteok.com/api", {
    headers: {
      "User-Agent": "job-hunt-bot (personal use)",
    },
  });
  if (!response.ok) {
    throw new Error(`RemoteOK HTTP error: ${response.status}`);
  }
  const json = (await response.json()) as unknown[];

  // Skip the first metadata element.
  const rawJobs = json.slice(1) as RemoteOKJob[];

  // Adapter: map RemoteOK's shape to canonical.
  return rawJobs.map((raw) => ({
    source: "remoteok" as const,
    id: String(raw.id), // normalize number/string → string
    title: raw.position, // field rename
    company_name: raw.company, // field rename
    location: raw.location ?? "Remote", // default if missing
    remote: true, // every RemoteOK job is remote
    url: raw.apply_url ?? raw.url, // prefer apply_url, fall back to url
    description: raw.description,
    job_types: raw.tags ?? [], // map tags into job_types slot
    created_at: Math.floor(new Date(raw.date).getTime() / 1000), // ISO → unix seconds
  }));
}

// Markdown output

function formatMarkdown(rankedJobs: RankedJob[]): string {
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const lines: string[] = [];

  lines.push(`# Job Hunt — ${today}`);
  lines.push("");
  lines.push(
    `${rankedJobs.length} jobs ranked. Sorted by score, highest first.`,
  );
  lines.push("");

  for (const job of rankedJobs) {
    const postedDate = new Date(job.created_at * 1000)
      .toISOString()
      .slice(0, 10);
    const remoteTag = job.remote ? "🏠 remote" : "🏢 onsite";

    lines.push(`## ${job.score}/100 — ${job.title}`);
    lines.push("");
    lines.push(`**${job.company_name}** · ${job.location} · ${remoteTag}`);
    lines.push("");
    lines.push(`**Why this fits:** ${job.why_this_fits}`);
    lines.push("");
    lines.push(`- **Language:** ${job.language}`);
    lines.push(`- **Stack match:** ${job.stack_match}`);
    lines.push(`- **Company type:** ${job.company_type}`);
    lines.push(`- **Posted:** ${postedDate}`);
    lines.push(`- **Apply:** ${job.url}`);
    lines.push("");
    lines.push("---");
    lines.push("");
  }

  return lines.join("\n");
}

// ============================================================
// Multi-source fetch
// ============================================================
// Runs all source adapters in parallel using Promise.allSettled,
// so one source failing doesn't kill the whole run.

async function fetchAllSources(): Promise<Job[]> {
  const sources: Array<{ name: JobSource; fetcher: () => Promise<Job[]> }> = [
    { name: "arbeitnow", fetcher: fetchArbeitnow },
    { name: "remoteok", fetcher: fetchRemoteOK },
  ];

  // Promise.allSettled never rejects — each result is either fulfilled or rejected.
  const results = await Promise.allSettled(sources.map((s) => s.fetcher()));

  const allJobs: Job[] = [];
  results.forEach((result, i) => {
    const sourceName = sources[i]!.name;
    if (result.status === "fulfilled") {
      console.log(`  ${sourceName}: ${result.value.length} jobs`);
      allJobs.push(...result.value);
    } else {
      console.warn(`  ${sourceName}: FAILED — ${result.reason}`);
    }
  });

  return allJobs;
}

// ============================================================
// Deduplication
// ============================================================
// Some jobs appear on multiple sources. We dedupe by (company + title),
// normalized to lowercase + trimmed so minor formatting differences match.
// When duplicates exist, we keep the first occurrence.

function dedupe(jobs: Job[]): Job[] {
  const seen = new Set<string>();
  const result: Job[] = [];

  for (const job of jobs) {
    const key = `${job.company_name.toLowerCase().trim()}|${job.title.toLowerCase().trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(job);
  }

  return result;
}

// ============================================================
// Applied filter
// ============================================================
// Removes jobs the user has already applied to.
// Cheap O(n) pass using a pre-built key Set.

function filterApplied(jobs: Job[], appliedKeys: Set<string>): Job[] {
  return jobs.filter((job) => !appliedKeys.has(`${job.source}|${job.id}`));
}

// Main flow

console.log("Fetching sources...");
const allJobs = await fetchAllSources();
console.log(`Total fetched: ${allJobs.length} jobs across all sources`);

const deduped = dedupe(allJobs);
console.log(
  `After dedup: ${deduped.length} jobs (${allJobs.length - deduped.length} duplicates removed)`,
);

// Load applied jobs and filter them out *before* the seniority filter.
// Cheap first, expensive later — the predicate pushdown principle.
const appliedStore = loadApplied();
const appliedKeys = buildAppliedKeySet(appliedStore);
const afterApplied = filterApplied(deduped, appliedKeys);
console.log(
  `After applied filter: ${afterApplied.length} jobs (${deduped.length - afterApplied.length} already applied)`,
);

const filtered = afterApplied.filter((job) => !isWrongSeniority(job));
console.log(`After seniority filter: ${filtered.length} jobs`);

if (filtered.length === 0) {
  console.log("Nothing survived the filter. Try again later.");
  process.exit(0);
}

console.log("Asking Claude to rank...");
const rankings = await rankJobs(filtered);
console.log(`Got ${rankings.length} rankings back`);

// Merge rankings into jobs by slug.
const ranked: RankedJob[] = [];
for (const ranking of rankings) {
  const job = filtered.find((j) => j.id === ranking.id);
  if (!job) {
    console.warn(
      `Warning: Claude returned ranking for unknown slug "${ranking.id}", skipping`,
    );
    continue;
  }
  ranked.push({ ...job, ...ranking });
}

// Sort highest score first.
ranked.sort((a, b) => b.score - a.score);

// Write the markdown report.
const today = new Date().toISOString().slice(0, 10);
const outputPath = `jobs-${today}.md`;
writeFileSync(outputPath, formatMarkdown(ranked), "utf-8");

console.log(`\n✅ Wrote ${outputPath}`);
console.log(`\nTop 3:`);
ranked.slice(0, 3).forEach((job, i) => {
  console.log(`  ${i + 1}. [${job.score}] ${job.title} — ${job.company_name}`);
});
