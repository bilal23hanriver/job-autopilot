import type { Page } from "playwright";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { Job, Profile } from "../types.js";
import { openContext, gotoQuiet, isWalled } from "../sources/browser.js";
import { ROOT } from "../core/config.js";
import { log } from "../util/log.js";

/**
 * HARD RULE FOR THIS MODULE: it never clicks submit, apply-now-confirm, pay,
 * or any terminal control. It fills what it can, flags what it cannot, then
 * hands the live browser to you. The last click is always yours.
 */
const SUBMIT_PATTERN = /submit|apply now|send application|finish|confirm|pay/i;

interface FieldPlan { patterns: RegExp[]; value: string; label: string }

function buildPlan(profile: Profile): FieldPlan[] {
  const id = profile.identity;
  const work = profile.work as Record<string, string>;
  const p = (label: string, value: string, ...patterns: RegExp[]): FieldPlan => ({ label, value, patterns });

  return [
    p("first name", id.firstName ?? "", /first[_\s-]?name/i, /^fname$/i, /given[_\s-]?name/i),
    p("last name", id.lastName ?? "", /last[_\s-]?name/i, /^lname$/i, /surname/i, /family[_\s-]?name/i),
    p("full name", id.fullName ?? "", /full[_\s-]?name/i, /^name$/i, /your[_\s-]?name/i),
    p("email", id.email ?? "", /e-?mail/i),
    p("phone", id.phone ?? "", /phone/i, /mobile/i, /contact[_\s-]?number/i),
    p("location", id.location ?? "", /^location$/i, /current[_\s-]?city/i, /where.*based/i),
    p("city", id.city ?? "", /^city$/i),
    p("state", id.state ?? "", /^state$/i, /province/i),
    p("country", id.country ?? "", /^country$/i),
    p("linkedin", id.linkedin ?? "", /linked[_\s-]?in/i),
    p("github", id.github ?? "", /git[_\s-]?hub/i),
    p("portfolio", id.portfolio || id.github || "", /portfolio/i, /website/i, /personal[_\s-]?site/i),
    p("notice period", work.noticePeriodText ?? "", /notice[_\s-]?period/i),
    p("current company", work.currentCompany ?? "", /current[_\s-]?(employer|company)/i),
    p("current title", work.currentTitle ?? "", /current[_\s-]?(title|role|designation)/i),
    p("years of experience", String(work.yearsExperience ?? ""), /years?[_\s-]?of[_\s-]?experience/i, /total[_\s-]?experience/i, /^experience$/i),
  ].filter((f) => f.value);
}

export interface AutofillResult {
  filled: string[];
  skipped: string[];
  resumeUploaded: boolean;
  blockedBy?: string;
}

export async function autofillApplication(job: Job, profile: Profile): Promise<AutofillResult> {
  const result: AutofillResult = { filled: [], skipped: [], resumeUploaded: false };
  const target = job.applyUrl ?? job.url;
  if (!target) { result.blockedBy = "no apply URL on this job"; return result; }

  // Headful on purpose: you must be able to see and finish the form.
  const ctx = await openContext(false);
  const page = await ctx.newPage();

  if (!(await gotoQuiet(page, target))) {
    result.blockedBy = "could not load the application page";
    return result;
  }
  const wall = await isWalled(page, "apply");
  if (wall) {
    // We do not solve these. You take over in the window that is already open.
    result.blockedBy = `${wall} - complete it yourself in the open window`;
    log.warn(result.blockedBy);
    return result;
  }

  await dismissCookieBanners(page);

  for (const field of buildPlan(profile)) {
    const ok = await fillField(page, field);
    (ok ? result.filled : result.skipped).push(field.label);
  }

  result.resumeUploaded = await uploadResume(page, profile);
  await answerKnownQuestions(page, profile, result);
  const unanswered = await markUnanswered(page);
  result.skipped.push(...unanswered);

  log.ok(`filled: ${result.filled.join(", ") || "(nothing)"}`);
  if (result.skipped.length) log.warn(`left for you: ${[...new Set(result.skipped)].join(", ")}`);
  log.step("Browser is open and will stay open. Review every field, then click submit yourself.");
  log.info("This tool does not submit applications. Press Ctrl+C here when you are done.");

  await page.waitForTimeout(30 * 60_000).catch(() => {});
  return result;
}

async function fillField(page: Page, field: FieldPlan): Promise<boolean> {
  const inputs = page.locator("input:visible, textarea:visible, select:visible");
  const n = Math.min(await inputs.count(), 120);
  for (let i = 0; i < n; i++) {
    const el = inputs.nth(i);
    const hay = [
      await el.getAttribute("name"), await el.getAttribute("id"),
      await el.getAttribute("placeholder"), await el.getAttribute("aria-label"),
      await el.getAttribute("autocomplete"),
    ].filter(Boolean).join(" ");
    if (!hay || !field.patterns.some((p) => p.test(hay))) continue;
    if (await el.inputValue().catch(() => "")) return true; // already set, leave it
    try {
      const tag = await el.evaluate((e) => e.tagName.toLowerCase());
      if (tag === "select") await el.selectOption({ label: field.value }).catch(() => {});
      else await el.fill(field.value, { timeout: 4000 });
      return true;
    } catch { return false; }
  }
  return false;
}

async function uploadResume(page: Page, profile: Profile): Promise<boolean> {
  const path = resolve(ROOT, profile.assets.resumePdf);
  if (!existsSync(path)) { log.warn(`resume not found at ${profile.assets.resumePdf} - upload it by hand`); return false; }
  const fileInput = page.locator("input[type=file]").first();
  if (!(await fileInput.count())) return false;
  try { await fileInput.setInputFiles(path, { timeout: 8000 }); log.ok("resume attached"); return true; }
  catch { return false; }
}

async function answerKnownQuestions(page: Page, profile: Profile, result: AutofillResult): Promise<void> {
  for (const [question, answer] of Object.entries(profile.formAnswers)) {
    const key = question.toLowerCase().slice(0, 28);
    const group = page.locator(`:is(label,legend,div,fieldset):has-text("${key.replace(/"/g, "")}")`).first();
    if (!(await group.count().catch(() => 0))) continue;
    const sel = group.locator("xpath=following::select[1]");
    if (await sel.count().catch(() => 0)) {
      const done = await sel.selectOption({ label: answer }).then(() => true).catch(() => false);
      if (done) { result.filled.push(question); continue; }
    }
    const ta = group.locator("xpath=following::textarea[1]");
    if (await ta.count().catch(() => 0)) {
      const done = await ta.fill(answer, { timeout: 3000 }).then(() => true).catch(() => false);
      if (done) { result.filled.push(question); continue; }
    }
    result.skipped.push(question);
  }
}

/** Outline anything still empty and required, so it is obvious on screen. */
async function markUnanswered(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const labels: string[] = [];
    document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      "input[required], textarea[required], select[required], [aria-required='true']",
    ).forEach((el) => {
      if (el.type === "hidden" || el.type === "file") return;
      if (el.value) return;
      el.style.outline = "3px solid #e11d48";
      el.style.outlineOffset = "2px";
      const name = el.getAttribute("aria-label") || el.getAttribute("name") || el.id || "unnamed required field";
      labels.push(name);
    });
    return labels;
  }).catch(() => []);
}

async function dismissCookieBanners(page: Page): Promise<void> {
  // Decline non-essential wherever a decline option exists.
  for (const t of ["Reject all", "Decline", "Only essential", "Necessary only", "Reject"]) {
    const b = page.getByRole("button", { name: new RegExp(t, "i") }).first();
    if (await b.count().catch(() => 0)) { await b.click({ timeout: 2500 }).catch(() => {}); return; }
  }
}

/** Guard used by tests: proves no selector in this module targets a submit control. */
export const NEVER_CLICKED = SUBMIT_PATTERN;
