// Offline end-to-end check: no network, no browser. Exercises scorer -> store
// -> dedupe -> tailor(template) -> digest with fixture listings.
import { loadProfile, loadSearch } from "../dist/core/config.js";
import { makeScorer, extractYears } from "../dist/core/score.js";
import { load, save, upsert, all, setStatus, jobKey } from "../dist/core/store.js";
import { tailor, writeApplicationPack, matchedKeywords } from "../dist/tailor/engine.js";
import { buildDigest, writeDigest } from "../dist/report/digest.js";

const profile = loadProfile();
const cfg = loadSearch();
const scorer = makeScorer(profile, cfg);
let fails = 0;
const check = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  :: " + extra : ""}`);
  if (!cond) fails++;
};

const fixtures = [
  { source: "greenhouse", sourceId: "acme:1", company: "Acme", title: "Senior Frontend Engineer",
    location: "Remote - India", url: "https://x/1", postedAt: new Date().toISOString(),
    description: "We need 5+ years of experience with React.js, Next.js, TypeScript, Redux and Tailwind CSS. SSR and Core Web Vitals matter. GraphQL a plus. Kubernetes exposure welcome." },
  { source: "lever", sourceId: "acme:dup", company: "ACME  Inc.", title: "Senior Frontend Engineer (Remote)",
    location: "Bengaluru, India", url: "https://x/1b",
    description: "Same requisition, posted on a second board with a fuller write-up. You will work on React.js, Next.js and TypeScript across a large product surface, own Redux state design, and push Tailwind CSS into a shared component library. We care about SSR, Core Web Vitals, GraphQL, Storybook and Playwright coverage, and about mentoring. Kubernetes exposure welcome." },
  { source: "naukri", sourceId: "n:2", company: "Blub", title: "Angular Developer",
    location: "Pune", url: "https://x/2", description: "Angular 17, RxJS, NgRx. 4+ years." },
  { source: "linkedin", sourceId: "l:3", company: "Cee", title: "Frontend Intern",
    location: "Remote", url: "https://x/3", description: "Internship. HTML CSS JavaScript. 0 years experience." },
  { source: "ashby", sourceId: "a:4", company: "Dee", title: "Staff Frontend Engineer",
    location: "Remote - US", url: "https://x/4", description: "12+ years of experience required. React, Next.js, TypeScript." },
];

check("extractYears '5+ years'", extractYears("we need 5+ years of experience") === 5);
check("extractYears '3 to 6 years'", extractYears("3 to 6 years") === 3);
check("extractYears none", extractYears("no numbers here") === null);

const a = scorer(fixtures[0]), b = scorer(fixtures[2]), c = scorer(fixtures[3]), d = scorer(fixtures[4]);
check("strong React JD scores high", a.score >= 60, `got ${a.score}`);
check("Angular JD scores 0 (off-stack)", b.score === 0, `got ${b.score}`);
check("intern blocked to 0", c.score === 0, `got ${c.score}`);
check("12y staff role penalised", d.score < a.score, `staff ${d.score} vs match ${a.score}`);
check("score reasons are populated", a.reasons.length >= 3, a.reasons.join(" | "));

const k1 = jobKey(fixtures[0]), k2 = jobKey(fixtures[1]);
check("cross-board dedupe collapses the duplicate", k1 === k2, `${k1.slice(0,6)} vs ${k2.slice(0,6)}`);

const db = { jobs: {} };
const r1 = upsert(db, fixtures, scorer);
check("5 fixtures -> 4 unique rows", all(db).length === 4, `added ${r1.added}`);
const r2 = upsert(db, fixtures, scorer);
check("re-collect adds nothing", r2.added === 0 && all(db).length === 4, `added ${r2.added}`);

const merged = all(db).find((j) => j.company === "Acme");
check("merge keeps the longer description", (merged.description ?? "").includes("Storybook"));

const { have, missing } = matchedKeywords(merged, profile);
check("matched keywords found", have.includes("react.js") && have.includes("next.js"), have.slice(0,6).join(","));
check("absent skill flagged as a gap", missing.includes("kubernetes"), missing.join(",") || "(none)");
check("owned skill not mis-flagged (Tailwind CSS vs tailwind)", !missing.includes("tailwind"), missing.join(",") || "(none)");

const t = await tailor(merged, profile);
check("template tailoring works without an API key", t.source === "template" && t.bullets.length > 0);
check("cover letter mentions the company", t.coverLetter.includes("Acme"));
const packed = writeApplicationPack(merged, profile, t);
check("application pack written", !!packed.dir);

setStatus(db, merged.id, "applied");
check("status transition + appliedAt stamp", db.jobs[merged.id].status === "applied" && !!db.jobs[merged.id].appliedAt);

// --- title gate + sponsorship (added after the first live run surfaced
// "Forward Deployed Engineer" as a top frontend match) ---
const offTitle = { source: "greenhouse", sourceId: "x:9", company: "Dbx", title: "Sr. Forward Deployed Engineer",
  location: "Remote", url: "https://x/9",
  description: "You will work with React, Next.js, TypeScript, Redux and Tailwind CSS alongside customers. 5+ years." };
const onTitle = { ...offTitle, sourceId: "x:10", title: "Senior Frontend Engineer", url: "https://x/10" };
const sOff = scorer(offTitle), sOn = scorer(onTitle);
check("off-title role capped by the gate", sOff.score <= 20, `got ${sOff.score}`);
check("same JD with a frontend title scores high", sOn.score >= 60, `got ${sOn.score}`);
check("gate explains itself", sOff.reasons.some((r) => r.includes("not a frontend title")), sOff.reasons.join(" | "));

const noSpon = { ...onTitle, sourceId: "x:11", url: "https://x/11",
  description: onTitle.description + " Applicants must be legally authorized to work in the United States; we are unable to sponsor." };
const sNo = scorer(noSpon);
check("no-sponsorship role penalised", sNo.score < sOn.score, `${sNo.score} vs ${sOn.score}`);
check("sponsorship reason shown", sNo.reasons.some((r) => r.includes("no sponsorship")), sNo.reasons.join(" | "));

const html = buildDigest(db, cfg.scoring.minScoreToSurface, { greenhouse: 2, naukri: 0 }, { cutshort: "timeout" });
check("digest renders rows", html.includes("<table") || html.includes("Nothing new"));
check("digest flags a zero-yield source", html.includes("returned nothing"));
check("digest lists the failed source", html.includes("cutshort"));
writeDigest(html);

console.log(`\n${fails === 0 ? "ALL CHECKS PASSED" : fails + " CHECK(S) FAILED"}`);
process.exit(fails ? 1 : 0);
