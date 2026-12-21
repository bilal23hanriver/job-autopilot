import "dotenv/config";
import { writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadProfile, loadSearch, loadCompanies, ROOT } from "./core/config.js";
import { load, save, upsert, all, byStatus, setStatus, markStale } from "./core/store.js";
import { makeScorer } from "./core/score.js";
import { collectAll } from "./sources/index.js";
import { tailor, writeApplicationPack } from "./tailor/engine.js";
import { autofillApplication } from "./apply/autofill.js";
import { buildDigest, writeDigest } from "./report/digest.js";
import { probeGreenhouse } from "./sources/greenhouse.js";
import { probeLever } from "./sources/lever.js";
import { probeAshby } from "./sources/ashby.js";
import { openContext } from "./sources/browser.js";
import { log } from "./util/log.js";
import type { JobStatus } from "./types.js";

const STATUSES: JobStatus[] = ["new", "shortlisted", "tailored", "ready", "applied", "replied", "interview", "offer", "rejected", "skipped", "stale"];

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  switch (cmd) {
    case "collect":  return cmdCollect();
    case "digest":   return cmdDigest();
    case "tailor":   return cmdTailor(args[0]);
    case "apply":    return cmdApply(args[0]);
    case "mark":     return cmdMark(args[0], args[1]);
    case "status":   return cmdStatus();
    case "list":     return cmdList(args[0]);
    case "login":    return cmdLogin();
    case "verify":   return cmdVerify();
    default:         return usage();
  }
}

function usage() {
  console.log(`
job-autopilot

  npm run jp -- login            Open a browser; sign in to LinkedIn/Naukri/etc by hand (once)
  npm run jp -- verify           Probe every ATS board slug; prune the dead ones
  npm run jp -- collect          Pull listings from every enabled source, score, dedupe
  npm run jp -- digest           Write output/digest-latest.html
  npm run jp -- list [status]    Print tracked jobs (default: new)
  npm run jp -- tailor <id>      Build a tailored resume + cover letter pack
  npm run jp -- apply <id>       Open the form, autofill it, hand you the browser
  npm run jp -- mark <id> <s>    Set status: ${STATUSES.join(" | ")}
  npm run jp -- status           Pipeline counts

  npm run daily                  collect + digest
`);
}

async function cmdCollect() {
  const profile = loadProfile(), cfg = loadSearch(), companies = loadCompanies();
  const scorer = makeScorer(profile, cfg);
  const db = load();

  const report = await collectAll(cfg, companies);
  const { added, updated } = upsert(db, report.jobs, scorer);
  const stale = markStale(db, 14);
  db.lastRun = new Date().toISOString();
  save(db);

  log.step("collect summary");
  log.ok(`${report.jobs.length} listings seen | ${added} new | ${updated} updated | ${stale} marked stale`);
  const surfaced = all(db).filter((j) => j.status === "new" && j.score >= cfg.scoring.minScoreToSurface).length;
  log.ok(`${surfaced} above score ${cfg.scoring.minScoreToSurface}`);
  for (const [k, v] of Object.entries(report.perSource)) if (v === 0) log.warn(`${k} returned 0 - login expired or selectors drifted`);
  for (const [k, v] of Object.entries(report.failures)) log.error(`${k}: ${v}`);
  writeFileSync(resolve(ROOT, "data/last-run.json"), JSON.stringify(report.perSource, null, 2));
}

function cmdDigest() {
  const cfg = loadSearch(), db = load();
  let perSource: Record<string, number> = {};
  try { perSource = JSON.parse(readFileSync(resolve(ROOT, "data/last-run.json"), "utf8")) as Record<string, number>; } catch { /* first run */ }
  const p = writeDigest(buildDigest(db, cfg.scoring.minScoreToSurface, perSource, {}));
  log.ok(`digest: ${p}`);
}

function findJob(idPrefix: string | undefined) {
  if (!idPrefix) { log.error("need a job id (first 6 chars are enough)"); process.exit(1); }
  const db = load();
  const matches = all(db).filter((j) => j.id.startsWith(idPrefix));
  if (!matches.length) { log.error(`no job starting with "${idPrefix}"`); process.exit(1); }
  if (matches.length > 1) { log.error(`"${idPrefix}" matches ${matches.length} jobs - use more characters`); process.exit(1); }
  return { db, job: matches[0]! };
}

async function cmdTailor(idPrefix?: string) {
  const profile = loadProfile();
  const { db, job } = findJob(idPrefix);
  log.step(`tailoring: ${job.title} @ ${job.company}`);
  const t = await tailor(job, profile);
  const { dir, resumeMd, coverMd } = writeApplicationPack(job, profile, t);
  job.tailoredResumePath = resumeMd;
  job.coverLetterPath = coverMd;
  if (job.status === "new") job.status = "tailored";
  save(db);
  log.ok(`pack written: ${dir}`);
  if (t.source === "template") log.warn("no ANTHROPIC_API_KEY - used the template engine; bullets are reordered, not rewritten");
}

async function cmdApply(idPrefix?: string) {
  const profile = loadProfile();
  const { db, job } = findJob(idPrefix);
  log.step(`opening: ${job.title} @ ${job.company}`);
  log.info(job.applyUrl ?? job.url);
  const r = await autofillApplication(job, profile);
  if (r.blockedBy) log.warn(`blocked: ${r.blockedBy}`);
  job.unansweredFields = [...new Set(r.skipped)];
  if (job.status === "tailored" || job.status === "new") job.status = "ready";
  save(db);
  log.info("when you have submitted it: npm run jp -- mark " + job.id.slice(0, 6) + " applied");
}

function cmdMark(idPrefix?: string, status?: string) {
  if (!status || !STATUSES.includes(status as JobStatus)) {
    log.error(`status must be one of: ${STATUSES.join(", ")}`); process.exit(1);
  }
  const { db, job } = findJob(idPrefix);
  setStatus(db, job.id, status as JobStatus);
  save(db);
  log.ok(`${job.title} @ ${job.company} -> ${status}`);
}

function cmdStatus() {
  const db = load();
  const jobs = all(db);
  log.step("pipeline");
  for (const s of STATUSES) {
    const n = jobs.filter((j) => j.status === s).length;
    if (n) console.log(`  ${s.padEnd(12)} ${n}`);
  }
  console.log(`  ${"TOTAL".padEnd(12)} ${jobs.length}`);
  const applied = jobs.filter((j) => j.appliedAt);
  if (applied.length) {
    const replies = jobs.filter((j) => ["replied", "interview", "offer"].includes(j.status)).length;
    console.log(`\n  applied ${applied.length} | replies ${replies} | reply rate ${Math.round((replies / applied.length) * 100)}%`);
  }
  if (db.lastRun) console.log(`\n  last collect: ${db.lastRun}`);
}

function cmdList(status = "new") {
  const cfg = loadSearch(), db = load();
  const jobs = byStatus(db, status as JobStatus)
    .filter((j) => status !== "new" || j.score >= cfg.scoring.minScoreToSurface)
    .sort((a, b) => b.score - a.score);
  if (!jobs.length) { log.info(`no jobs with status "${status}"`); return; }
  for (const j of jobs) {
    console.log(`${String(j.score).padStart(3)}  ${j.id.slice(0, 6)}  ${j.title.slice(0, 48).padEnd(48)} ${j.company.slice(0, 22).padEnd(22)} ${j.source}`);
  }
  console.log(`\n${jobs.length} shown`);
}

async function cmdLogin() {
  const cfg = loadSearch();
  const candidates: Array<[string, string]> = [
    ["linkedin", "https://www.linkedin.com/login"],
    ["naukri", "https://www.naukri.com/nlogin/login"],
    ["instahyre", "https://www.instahyre.com/login/"],
    ["cutshort", "https://cutshort.io/login"],
  ];
  const sites = candidates.filter(([n]) => cfg.boards[n]?.enabled && cfg.boards[n]?.requiresLogin);

  log.step("Launching Chromium with a persistent profile...");
  const ctx = await openContext(false);

  for (const [name, url] of sites) {
    const p = await ctx.newPage();
    await p.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 })
      .catch(() => log.warn(`${name}: page did not load - open it yourself in the window`));
  }
  // launchPersistentContext opens its own blank page; close it so the tabs are all useful.
  const first = ctx.pages()[0];
  if (first && first.url() === "about:blank") await first.close().catch(() => {});

  log.step("A SEPARATE BROWSER WINDOW IS NOW OPEN.");
  log.warn("It opens BEHIND your editor. Use the app switcher - it is called 'Chromium', not your normal Chrome.");
  log.info(`Tabs: ${sites.map(([n]) => n).join(", ")}`);
  log.info("Sign in to each site you want to use.");
  log.info("Then CLOSE THE BROWSER WINDOW. This command exits by itself when you do.");
  log.warn("Do NOT press Ctrl+C: that kills Chromium before it flushes cookies to disk, and the sign-ins are lost.");

  let closed = false;
  let domains: string[] = [];
  ctx.on("close", () => { closed = true; });

  const started = Date.now();
  while (!closed) {
    await new Promise((r) => { setTimeout(r, 15_000); });
    if (closed) break;
    try {
      const cookies = await ctx.cookies();
      domains = [...new Set(cookies.map((c) =>
        c.domain.replace(/^\./, "").split(".").slice(-2).join(".")))].sort();
    } catch { break; }
    const mins = Math.floor((Date.now() - started) / 60_000);
    log.info(`still waiting (${mins}m) - signed in so far: ${domains.join(", ") || "nothing yet"}`);
  }

  if (domains.length) {
    log.ok(`browser closed. sessions saved for: ${domains.join(", ")}`);
  } else {
    log.warn("browser closed but no cookies were captured - the logged-in sources will hit login walls.");
    log.warn("Run `npm run jp -- login` again and sign in before closing the window.");
  }
}

async function cmdVerify() {
  const companies = loadCompanies();
  const live: Record<string, string[]> = { greenhouse: [], lever: [], ashby: [] };
  const dead: string[] = [];
  const probes: Array<[string, string, (s: string) => Promise<boolean>]> = [
    ...(companies.greenhouse ?? []).map((c) => ["greenhouse", c, probeGreenhouse] as [string, string, (s: string) => Promise<boolean>]),
    ...(companies.lever ?? []).map((c) => ["lever", c, probeLever] as [string, string, (s: string) => Promise<boolean>]),
    ...(companies.ashby ?? []).map((c) => ["ashby", c, probeAshby] as [string, string, (s: string) => Promise<boolean>]),
  ];
  log.step(`probing ${probes.length} board slugs`);
  for (const [board, slug, probe] of probes) {
    const ok = await probe(slug);
    if (ok) { live[board]!.push(slug); log.ok(`${board}/${slug}`); }
    else { dead.push(`${board}/${slug}`); }
    await new Promise((r) => setTimeout(r, 250));
  }
  const out = { _note: `Verified ${new Date().toISOString().slice(0, 10)}. Dropped: ${dead.join(", ") || "none"}`, ...live };
  writeFileSync(resolve(ROOT, "config/companies.json"), JSON.stringify(out, null, 2));
  log.step("verify summary");
  log.ok(`${probes.length - dead.length} live, ${dead.length} dropped`);
  if (dead.length) log.warn(`dropped: ${dead.join(", ")}`);
}

main().catch((e) => { log.error(e instanceof Error ? e.stack ?? e.message : String(e)); process.exit(1); });
