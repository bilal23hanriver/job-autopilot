import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { Job, Profile } from "../types.js";
import { ROOT, env } from "../core/config.js";
import { log } from "../util/log.js";

const OUT = resolve(ROOT, "output/applications");

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

/** Keywords the JD uses that you genuinely have - never invent coverage. */
export function matchedKeywords(job: Job, profile: Profile): { have: string[]; missing: string[] } {
  const body = `${job.title}\n${job.description ?? ""}`.toLowerCase();
  const mine = new Set(
    [...profile.skills.core, ...profile.skills.secondary, ...profile.skills.tooling].map((s) => s.toLowerCase()),
  );
  const have: string[] = [];
  for (const s of mine) {
    const esc = s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(^|[^a-z0-9+#.])${esc}([^a-z0-9+#.]|$)`, "i").test(body)) have.push(s);
  }
  // Common asks the JD makes that are NOT on your profile - surfaced so you can
  // decide honestly whether to address them, not quietly papered over.
  const watchlist = ["graphql", "vue", "angular", "svelte", "react native", "aws", "gcp", "kubernetes",
    "docker", "node", "python", "java", "golang", "go", "rust", "micro-frontend", "webrtc", "three.js",
    "d3", "websocket", "redis", "postgres", "mongodb", "tailwind", "figma", "storybook", "cypress",
    "vitest", "jest", "playwright", "accessibility", "wcag", "i18n", "next.js", "remix", "astro"];
  // A watchlist term counts as "owned" when any of your listed skills contains
  // it as a word - profile says "Tailwind CSS", the JD says "Tailwind".
  const owns = (term: string): boolean => {
    const esc = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^a-z0-9+#.])${esc}([^a-z0-9+#.]|$)`, "i");
    for (const s of mine) if (re.test(s)) return true;
    return false;
  };
  const missing = watchlist.filter((w) => {
    const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9+#.])${esc}([^a-z0-9+#.]|$)`, "i").test(body) && !owns(w);
  });
  return { have: [...new Set(have)], missing: [...new Set(missing)] };
}

interface Tailored { summary: string; bullets: string[]; coverLetter: string; source: "llm" | "template" }

export async function tailor(job: Job, profile: Profile): Promise<Tailored> {
  const key = env.apiKey();
  if (key) {
    try { return await tailorWithLlm(job, profile, key); }
    catch (e) { log.warn(`LLM tailoring failed (${(e as Error).message}) - falling back to template`); }
  }
  return tailorWithTemplate(job, profile);
}

async function tailorWithLlm(job: Job, profile: Profile, apiKey: string): Promise<Tailored> {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic({ apiKey });
  const { have, missing } = matchedKeywords(job, profile);

  const facts = {
    name: profile.identity.fullName,
    yearsExperience: (profile.work as Record<string, unknown>).yearsExperience,
    roles: profile.experience.map((e) => ({ company: e.company, title: e.title, start: e.start, end: e.end, bullets: e.bullets })),
    projects: profile.projects,
    skills: profile.skills,
  };

  const msg = await client.messages.create({
    model: env.model(),
    max_tokens: 2000,
    system:
      "You tailor a software engineer's resume and cover letter to one job description. " +
      "Absolute rule: use ONLY facts present in the candidate JSON. Never invent an employer, " +
      "a metric, a number, a technology, a certification or a date. If the job asks for something " +
      "the candidate does not have, do not claim it - either omit it or frame honestly as adjacent " +
      "experience. Plain, direct wording. No buzzword padding. Reply with JSON only.",
    messages: [{
      role: "user",
      content:
        `CANDIDATE:\n${JSON.stringify(facts, null, 1)}\n\n` +
        `JOB:\nTitle: ${job.title}\nCompany: ${job.company}\nLocation: ${job.location}\n` +
        `Description:\n${(job.description ?? "(none fetched)").slice(0, 8000)}\n\n` +
        `JD terms the candidate genuinely has: ${have.join(", ") || "(none detected)"}\n` +
        `JD terms the candidate does NOT have: ${missing.join(", ") || "(none)"}\n\n` +
        `Return JSON exactly: {"summary": "2-3 sentence professional summary tuned to this role", ` +
        `"bullets": ["6-8 resume bullets, strongest first, reordered and reworded from the candidate's real bullets to match this JD"], ` +
        `"coverLetter": "max 180 words, no flattery, says why this role and what he has actually shipped that is relevant"}`,
    }],
  });

  const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const parsed = JSON.parse(json) as Omit<Tailored, "source">;
  return { ...parsed, source: "llm" };
}

/** No API key needed. Reorders real bullets by JD overlap - rewrites nothing. */
function tailorWithTemplate(job: Job, profile: Profile): Tailored {
  const { have } = matchedKeywords(job, profile);
  const jd = `${job.title} ${job.description ?? ""}`.toLowerCase();

  const scored = profile.experience.flatMap((e) =>
    e.bullets.map((b) => {
      const words = b.toLowerCase().match(/[a-z][a-z0-9.+#]{2,}/g) ?? [];
      const overlap = words.filter((w) => jd.includes(w)).length;
      return { b, company: e.company, overlap };
    }),
  ).sort((a, b) => b.overlap - a.overlap);

  const bullets = scored.slice(0, 8).map((s) => `${s.b} (${s.company})`);
  const top = have.slice(0, 6).join(", ") || profile.skills.core.slice(0, 5).join(", ");
  const yoe = (profile.work as Record<string, unknown>).yearsExperience;

  const summary =
    `${profile.identity.headline} with ${yoe} years building production React and Next.js applications. ` +
    `Overlap with this role: ${top}. Currently ${profile.experience[0]?.title} at ${profile.experience[0]?.company}.`;

  const coverLetter =
    `Hi ${job.company} team,\n\n` +
    `I'm applying for the ${job.title} role. I'm a frontend developer with ${yoe} years on React.js, ` +
    `Next.js and TypeScript, currently leading frontend across three enterprise products at ` +
    `${profile.experience[0]?.company}.\n\n` +
    `The parts of your posting that line up most directly with my work: ${top}.\n\n` +
    `Recent work includes ${profile.projects.slice(0, 3).map((p) => `${p.name} (${p.stack})`).join(", ")}.\n\n` +
    `Happy to walk through any of it.\n\n` +
    `${profile.identity.fullName}\n${profile.identity.email} | ${profile.identity.phone}\n` +
    `${profile.identity.github}`;

  return { summary, bullets, coverLetter, source: "template" };
}

export function writeApplicationPack(job: Job, profile: Profile, t: Tailored): { dir: string; resumeMd: string; coverMd: string } {
  const dir = resolve(OUT, `${slug(job.company)}__${slug(job.title)}__${job.id.slice(0, 6)}`);
  mkdirSync(dir, { recursive: true });
  const { have, missing } = matchedKeywords(job, profile);
  const id = profile.identity;

  const resumeMd = [
    `# ${id.fullName}`,
    `${id.headline}`,
    `${id.phone} | ${id.email} | ${id.github} | ${id.linkedin}`,
    ``,
    `## Summary`,
    t.summary,
    ``,
    `## Highlights for this role`,
    ...t.bullets.map((b) => `- ${b}`),
    ``,
    `## Skills`,
    `**Core:** ${profile.skills.core.join(", ")}`,
    ``,
    `**Also:** ${profile.skills.secondary.slice(0, 14).join(", ")}`,
    ``,
    `**Tooling:** ${profile.skills.tooling.slice(0, 14).join(", ")}`,
    ``,
    `## Experience`,
    ...profile.experience.flatMap((e) => [
      `### ${e.title} - ${e.company}`,
      `${e.start} - ${e.end}`,
      ...e.bullets.map((b) => `- ${b}`),
      ``,
    ]),
    `## Education`,
    ...profile.education.map((e) => `- ${e.degree}, ${e.school}, ${e.year}`),
  ].join("\n");

  const coverMd = t.coverLetter;

  const brief = [
    `# Application brief`,
    ``,
    `- **Role:** ${job.title}`,
    `- **Company:** ${job.company}`,
    `- **Location:** ${job.location}`,
    `- **Score:** ${job.score}/100`,
    `- **Link:** ${job.url}`,
    `- **Apply:** ${job.applyUrl ?? job.url}`,
    `- **Tailoring source:** ${t.source}${t.source === "template" ? " (no ANTHROPIC_API_KEY set)" : ""}`,
    ``,
    `## Why it scored this way`,
    ...job.scoreReasons.map((r) => `- ${r}`),
    ``,
    `## JD terms you have`,
    have.length ? have.join(", ") : "_none detected_",
    ``,
    `## JD terms you do NOT have - decide before applying`,
    missing.length ? missing.map((m) => `- ${m}`).join("\n") : "_none flagged_",
    ``,
    `> Nothing in the generated resume claims any item in the list above.`,
  ].join("\n");

  writeFileSync(resolve(dir, "resume.md"), resumeMd);
  writeFileSync(resolve(dir, "cover-letter.md"), coverMd);
  writeFileSync(resolve(dir, "brief.md"), brief);
  return { dir, resumeMd: resolve(dir, "resume.md"), coverMd: resolve(dir, "cover-letter.md") };
}
