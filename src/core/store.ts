import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, dirname } from "node:path";
import type { Job, RawJob, JobStatus } from "../types.js";
import { ROOT } from "./config.js";

const DB_PATH = resolve(ROOT, "data/jobs.json");

/** Stable id across sources: company + normalised title + normalised location. */
export function jobKey(j: Pick<RawJob, "company" | "title" | "location">): string {
  const company = j.company.toLowerCase()
    // Legal and filler suffixes differ per board: "Acme" vs "ACME Inc." vs
    // "Acme Technologies Pvt Ltd" are one employer.
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(inc|llc|ltd|limited|pvt|private|corp|corporation|co|gmbh|bv|plc|labs|technologies|technology|tech|solutions|software|systems|global|india)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const title = j.title.toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9+#]+/g, " ")
    // Work-model and contract words are listed inconsistently across boards.
    .replace(/\b(remote|hybrid|onsite|on site|wfh|full time|fulltime|part time|contract|permanent|f t)\b/g, " ")
    .replace(/\b(i{1,3}|iv|v)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Location is deliberately NOT part of the key. The same requisition is
  // routinely posted as "Remote - India", "Bengaluru, India" and "Bangalore",
  // and you only want to apply once per company+role. The cost of this choice:
  // two genuinely distinct reqs with identical titles in different cities
  // collapse into one row.
  return createHash("sha1").update(`${company}|${title}`).digest("hex").slice(0, 16);
}

export interface Db { jobs: Record<string, Job>; lastRun?: string }

export function load(): Db {
  if (!existsSync(DB_PATH)) return { jobs: {} };
  try {
    return JSON.parse(readFileSync(DB_PATH, "utf8")) as Db;
  } catch {
    return { jobs: {} };
  }
}

export function save(db: Db): void {
  mkdirSync(dirname(DB_PATH), { recursive: true });
  const tmp = `${DB_PATH}.tmp`;
  writeFileSync(tmp, JSON.stringify(db, null, 2));
  renameSync(tmp, DB_PATH); // atomic: a crash mid-write never truncates the tracker
}

export interface UpsertResult { added: number; updated: number; jobs: Job[] }

export function upsert(db: Db, raws: RawJob[], scorer: (r: RawJob) => { score: number; reasons: string[] }): UpsertResult {
  const now = new Date().toISOString();
  let added = 0, updated = 0;
  const touched: Job[] = [];

  for (const raw of raws) {
    const id = jobKey(raw);
    const existing = db.jobs[id];
    if (existing) {
      existing.lastSeen = now;
      // A longer description from a second source is strictly better signal.
      if (raw.description && raw.description.length > (existing.description?.length ?? 0)) {
        existing.description = raw.description;
        const s = scorer({ ...raw });
        existing.score = s.score;
        existing.scoreReasons = s.reasons;
      }
      if (!existing.applyUrl && raw.applyUrl) existing.applyUrl = raw.applyUrl;
      updated++;
      touched.push(existing);
      continue;
    }
    const s = scorer(raw);
    const job: Job = {
      ...raw, id, score: s.score, scoreReasons: s.reasons,
      status: "new", firstSeen: now, lastSeen: now,
    };
    db.jobs[id] = job;
    added++;
    touched.push(job);
  }
  return { added, updated, jobs: touched };
}

export function setStatus(db: Db, id: string, status: JobStatus, notes?: string): boolean {
  const j = db.jobs[id];
  if (!j) return false;
  j.status = status;
  if (notes) j.notes = notes;
  if (status === "applied" && !j.appliedAt) j.appliedAt = new Date().toISOString();
  return true;
}

export const all = (db: Db): Job[] => Object.values(db.jobs);

export function byStatus(db: Db, ...s: JobStatus[]): Job[] {
  const set = new Set(s);
  return all(db).filter((j) => set.has(j.status));
}

/** Postings not seen in `days` scans are almost always closed. */
export function markStale(db: Db, days: number): number {
  const cutoff = Date.now() - days * 86_400_000;
  let n = 0;
  for (const j of all(db)) {
    const open = ["new", "shortlisted", "tailored", "ready"].includes(j.status);
    if (open && Date.parse(j.lastSeen) < cutoff) { j.status = "stale"; n++; }
  }
  return n;
}
