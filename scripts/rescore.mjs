// Re-score the existing tracker with the current scorer. No network: this
// validates a scoring change against real collected jobs before a new run.
import { loadProfile, loadSearch } from "../dist/core/config.js";
import { makeScorer } from "../dist/core/score.js";
import { load, save, all } from "../dist/core/store.js";

const profile = loadProfile(), cfg = loadSearch();
const scorer = makeScorer(profile, cfg);
const db = load();
const jobs = all(db);
const before = jobs.filter((j) => j.score >= cfg.scoring.minScoreToSurface).length;

for (const j of jobs) {
  const s = scorer(j);
  j.score = s.score;
  j.scoreReasons = s.reasons;
}
const surfaced = jobs.filter((j) => j.score >= cfg.scoring.minScoreToSurface);
if (process.argv.includes("--write")) { save(db); console.log("tracker rewritten\n"); }

console.log(`${jobs.length} jobs | above ${cfg.scoring.minScoreToSurface}: ${before} -> ${surfaced.length}\n`);
console.log("TOP 15 NOW:");
for (const j of surfaced.sort((a, b) => b.score - a.score).slice(0, 15)) {
  console.log(`  ${String(j.score).padStart(3)}  ${j.title.slice(0, 50).padEnd(50)} ${j.company.slice(0, 16).padEnd(16)} ${j.location.slice(0, 24)}`);
}
