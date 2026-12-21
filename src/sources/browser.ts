import { chromium, type BrowserContext, type Page } from "playwright";
import { resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { ROOT, env } from "../core/config.js";
import { jitter } from "../util/http.js";
import { log } from "../util/log.js";

const PROFILE_DIR = resolve(ROOT, ".browser-profile");

/**
 * One persistent Chromium profile, reused across runs. You sign in by hand once
 * via `jp login`; cookies then survive between collect runs. Nothing here
 * submits anything - these sources only read listing pages.
 */
export async function openContext(headless = true): Promise<BrowserContext> {
  mkdirSync(PROFILE_DIR, { recursive: true });
  // JP_HEADFUL=1 forces a visible window for the logged-in boards. Naukri and
  // Indeed fingerprint headless Chromium; a real window often walks straight
  // past a check that headless trips. It never overrides a caller that already
  // asked for headful (autofill).
  const effectiveHeadless = headless && !process.env.JP_HEADFUL;
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: effectiveHeadless,
    viewport: { width: 1440, height: 900 },
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
    args: ["--disable-blink-features=AutomationControlled"],
  });
  ctx.setDefaultTimeout(30_000);
  return ctx;
}

/** Human-paced wait. Do not lower this; fast scraping is what gets flagged. */
export const pace = () => jitter(env.minDelay(), env.maxDelay());

export async function gotoQuiet(page: Page, url: string): Promise<boolean> {
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await pace();
    return true;
  } catch (e) {
    log.warn(`nav failed ${url}: ${(e as Error).message}`);
    return false;
  }
}

/**
 * Bot-wall / login-wall detector. When this trips we STOP that source rather
 * than pushing through - no CAPTCHA solving, no wall bypassing.
 */
export async function isWalled(page: Page, source = "unknown"): Promise<string | null> {
  const url = page.url();
  const body = (await page.locator("body").innerText().catch(() => "")).slice(0, 3000);
  const low = body.toLowerCase();

  let reason: string | null = null;
  let matched = "";
  const hit = (re: RegExp, why: string) => {
    if (reason) return;
    const m = (why === "url" ? url : low).match(re);
    if (m) { reason = why === "url" ? "login wall" : why; matched = m[0]; }
  };
  hit(/\/(login|signin|checkpoint|authwall)/i, "url");
  hit(/are you a human|verify you are human|unusual traffic|captcha|access denied|rate limit/i, "bot check");
  hit(/sign in to continue|join linkedin|please log in/i, "login wall");

  if (reason) await dumpWall(page, source, reason, matched, url, body);
  return reason;
}

/**
 * When a source is stopped, write down exactly what the page showed. Without
 * this a "bot check" message is unfalsifiable - it could equally be a real
 * block or our own regex firing on innocent page text.
 */
async function dumpWall(page: Page, source: string, reason: string, matched: string, url: string, body: string): Promise<void> {
  try {
    const dir = resolve(ROOT, "output/debug");
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const base = resolve(dir, `${source}-${reason.replace(/\s+/g, "-")}-${stamp}`);
    writeFileSync(`${base}.txt`,
      `source:  ${source}\nreason:  ${reason}\nmatched: ${JSON.stringify(matched)}\nurl:     ${url}\n` +
      `title:   ${await page.title().catch(() => "?")}\n\n--- first 3000 chars of visible text ---\n${body}\n`);
    await page.screenshot({ path: `${base}.png`, fullPage: false }).catch(() => {});
    log.info(`wrote ${base.replace(ROOT, ".")}.txt and .png`);
  } catch { /* diagnostics must never break a run */ }
}

export async function textOf(page: Page, sel: string): Promise<string> {
  return (await page.locator(sel).first().innerText().catch(() => "")).trim();
}
