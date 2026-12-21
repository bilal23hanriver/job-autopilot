import type { Profile, RawJob, SearchConfig } from "../types.js";

const lc = (s: string) => s.toLowerCase();

/** Word-boundary match so "go" does not fire inside "google" or "django". */
function hasTerm(haystack: string, term: string): boolean {
  const esc = term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9+#.])${esc}([^a-z0-9+#.]|$)`, "i").test(haystack);
}

/** Pull "N+ years" style requirements out of a JD. */
export function extractYears(text: string): number | null {
  const pats = [
    /(\d{1,2})\s*\+?\s*(?:to|-|–)\s*\d{1,2}\s*(?:\+)?\s*years?/i,
    /(\d{1,2})\s*\+\s*years?/i,
    /minimum\s+of\s+(\d{1,2})\s+years?/i,
    /at\s+least\s+(\d{1,2})\s+years?/i,
    /(\d{1,2})\s+years?\s+of\s+(?:professional\s+)?experience/i,
  ];
  for (const p of pats) {
    const m = text.match(p);
    if (m?.[1]) {
      const n = Number(m[1]);
      if (n >= 0 && n <= 20) return n;
    }
  }
  return null;
}

export function detectRemote(job: RawJob): boolean {
  const hay = lc(`${job.title} ${job.location} ${job.description ?? ""}`.slice(0, 4000));
  if (/\b(hybrid|on-?site|in-?office)\b/.test(lc(job.location))) return false;
  return /\b(remote|work from home|wfh|anywhere|distributed)\b/.test(hay);
}

/**
 * A title that is actually a frontend role. This is a GATE, not a bonus: a JD
 * body that name-drops React does not make "Forward Deployed Engineer" a
 * frontend job, and letting skill hits outvote the title was what filled the
 * first digest with roles Bilal would never apply to.
 */
const FRONTEND_TITLE =
  /\b(front[- ]?end|frontend|react|next\.?js|nextjs|ui|ux|web|javascript|typescript|fullstack|full[- ]stack)\b/i;

/** Employers who state up front that they will not sponsor. */
const NO_SPONSORSHIP =
  /must be (?:legally )?authorized to work in the (?:us|u\.s\.|united states)|us work authorization required|without (?:requiring )?sponsorship|not able to sponsor|unable to sponsor|no visa sponsorship|do not (?:provide|offer) sponsorship/i;

export interface Scored { score: number; reasons: string[] }

export function makeScorer(profile: Profile, cfg: SearchConfig) {
  const w = cfg.scoring.weights;
  const yoe = Number((profile.work as Record<string, unknown>).yearsExperience ?? 0);

  const locTerms = cfg.enabledLocationGroups
    .flatMap((g) => cfg.locations[g] ?? [])
    .map(lc);

  return function score(job: RawJob): Scored {
    const title = lc(job.title);
    const body = lc(`${job.title}\n${job.description ?? ""}`).slice(0, 20_000);
    const loc = lc(job.location);
    const reasons: string[] = [];
    let total = 0;

    const add = (n: number, why: string) => { total += n; reasons.push(`${n > 0 ? "+" : ""}${n} ${why}`); };

    // --- title ---
    const exact = cfg.titles.find((t) => title === lc(t));
    const partial = cfg.titles.find((t) => hasTerm(title, t));
    if (exact) add(w.titleExact ?? 25, `title exact: "${exact}"`);
    else if (partial) add(w.titlePartial ?? 12, `title match: "${partial}"`);

    const blocked = cfg.titleBlocklist.find((b) => hasTerm(title, b));
    if (blocked) add(w.blockedTitle ?? -100, `blocked title term: "${blocked}"`);

    const titleRelevant = Boolean(exact || partial || FRONTEND_TITLE.test(title));

    // --- skills ---
    const hitCore = profile.skills.core.filter((s) => hasTerm(body, s));
    const hitSec = profile.skills.secondary.filter((s) => hasTerm(body, s));
    const hitTool = profile.skills.tooling.filter((s) => hasTerm(body, s));
    // Cap each bucket: a JD listing 15 buzzwords is not a better fit than one listing 5.
    if (hitCore.length) add(Math.min(hitCore.length, 5) * (w.coreSkill ?? 10), `core: ${hitCore.slice(0, 5).join(", ")}`);
    if (hitSec.length) add(Math.min(hitSec.length, 6) * (w.secondarySkill ?? 3), `secondary: ${hitSec.slice(0, 6).join(", ")}`);
    if (hitTool.length) add(Math.min(hitTool.length, 5) * (w.toolingSkill ?? 2), `tooling: ${hitTool.slice(0, 5).join(", ")}`);

    // Only penalise a rival framework when it is the job's subject, not a nice-to-have.
    for (const neg of profile.skills.negative) {
      if (hasTerm(title, neg)) add(w.negativeSkill ?? -12, `off-stack in title: "${neg}"`);
    }

    // --- location ---
    const remote = detectRemote(job);
    if (remote) add(w.remoteBonus ?? 8, "remote");
    if (locTerms.some((t) => loc.includes(t))) add(w.indiaBonus ?? 6, "location in target list");

    // --- seniority ---
    const need = extractYears(body);
    if (need !== null) {
      if (need > yoe + 2) add(w.seniorityMismatch ?? -20, `asks ${need}y, you have ${yoe}y`);
      else if (need < cfg.seniorityFloorYears) add(w.seniorityMismatch ?? -20, `junior role (${need}y)`);
      else reasons.push(`ok ${need}y requirement vs ${yoe}y`);
    }

    // --- work authorisation ---
    if ((profile.work as Record<string, unknown>).requiresSponsorship === true) {
      const m = body.match(NO_SPONSORSHIP);
      if (m) add(w.noSponsorship ?? -35, `employer states no sponsorship ("${m[0].slice(0, 42)}")`);
    }

    // --- freshness ---
    if (job.postedAt) {
      const ageDays = (Date.now() - Date.parse(job.postedAt)) / 86_400_000;
      if (Number.isFinite(ageDays)) {
        if (ageDays <= 3) add(w.freshPostingBonus ?? 10, "posted in last 3 days");
        else if (ageDays <= 7) add(Math.round((w.freshPostingBonus ?? 10) / 2), "posted this week");
        else if (ageDays > cfg.postingMaxAgeDays) add(-15, `posted ${Math.round(ageDays)}d ago`);
      }
    }

    // Hard gate. Applied last so the reasons still show what it scored on.
    if (cfg.scoring.requireTitleRelevance !== false && !titleRelevant) {
      const cap = cfg.scoring.offTitleCap ?? 20;
      if (total > cap) {
        reasons.push(`capped at ${cap}: "${job.title}" is not a frontend title`);
        total = cap;
      }
    }

    // Descriptions are what the score is built from; without one, say so rather
    // than letting a title-only match look as confident as a full read.
    if (!job.description) reasons.push("no description fetched - score is title/location only");

    return { score: Math.max(0, Math.min(100, Math.round(total))), reasons };
  };
}
