import type { Page } from "playwright";
import type { RawJob, SearchConfig, SourceName } from "../types.js";
import { openContext, gotoQuiet, isWalled, pace } from "./browser.js";
import { env } from "../core/config.js";
import { log } from "../util/log.js";

/**
 * Selector-driven listing reader. Job boards reshuffle their DOM every few
 * months, so each board is a small data block rather than bespoke code - when
 * one breaks you edit selectors here, not logic. `cardSel` may be a list; the
 * first one that matches wins.
 */
export interface BoardSpec {
  name: SourceName;
  buildUrl: (kw: string, page: number) => string;
  cardSel: string[];
  titleSel: string[];
  companySel: string[];
  locationSel: string[];
  linkSel?: string;
  idFromUrl: RegExp;
}

export async function fetchGenericBoard(spec: BoardSpec, cfg: SearchConfig): Promise<RawJob[]> {
  const board = cfg.boards[spec.name];
  if (!board?.enabled) return [];
  const keywords = board.keywords ?? ["frontend developer"];
  const out: RawJob[] = [];

  const ctx = await openContext(true);
  try {
    const page = await ctx.newPage();
    for (const kw of keywords) {
      for (let p = 0; p < env.maxPages(); p++) {
        const url = spec.buildUrl(kw, p);
        if (!(await gotoQuiet(page, url))) break;

        const wall = await isWalled(page, spec.name);
        if (wall) {
          log.warn(`${spec.name}: ${wall} - stopping. ${board.requiresLogin ? "Run `jp login` and sign in by hand." : ""}`);
          return out;
        }

        const rows = await scrape(page, spec);
        if (!rows.length) { log.info(`${spec.name} "${kw}" page ${p + 1}: nothing matched - selectors may have drifted`); break; }
        out.push(...rows);
        log.ok(`${spec.name} "${kw}" page ${p + 1}: ${rows.length}`);
        await pace();
      }
    }
  } finally {
    await ctx.close();
  }
  return out;
}

async function scrape(page: Page, spec: BoardSpec): Promise<RawJob[]> {
  for (const sel of spec.cardSel) {
    if (await page.locator(sel).first().isVisible().catch(() => false)) {
      await page.waitForSelector(sel, { timeout: 10_000 }).catch(() => {});
      break;
    }
  }
  const raw = await page.evaluate(
    ({ cardSel, titleSel, companySel, locationSel, linkSel }) => {
      const pick = (root: Element, sels: string[]): string => {
        for (const s of sels) {
          const el = root.querySelector(s) as HTMLElement | null;
          const t = el?.innerText?.trim();
          if (t) return t;
        }
        return "";
      };
      let cards: Element[] = [];
      for (const s of cardSel) {
        const found = Array.from(document.querySelectorAll(s));
        if (found.length) { cards = found; break; }
      }
      return cards.map((c) => {
        const a = (linkSel ? c.querySelector(linkSel) : c.querySelector("a")) as HTMLAnchorElement | null;
        return {
          title: pick(c, titleSel),
          company: pick(c, companySel),
          location: pick(c, locationSel),
          url: a?.href ?? "",
        };
      });
    },
    { cardSel: spec.cardSel, titleSel: spec.titleSel, companySel: spec.companySel, locationSel: spec.locationSel, linkSel: spec.linkSel ?? null },
  );

  const seen = new Set<string>();
  const jobs: RawJob[] = [];
  for (const r of raw) {
    if (!r.title || !r.url) continue;
    const id = r.url.match(spec.idFromUrl)?.[1] ?? r.url;
    if (seen.has(id)) continue;
    seen.add(id);
    jobs.push({
      source: spec.name, sourceId: id,
      title: r.title, company: r.company || "(unknown)",
      location: r.location, url: r.url.split("?")[0] ?? r.url,
    });
  }
  return jobs;
}

export const NAUKRI: BoardSpec = {
  name: "naukri",
  buildUrl: (kw, p) =>
    `https://www.naukri.com/${kw.replace(/\s+/g, "-")}-jobs${p ? `-${p + 1}` : ""}?k=${encodeURIComponent(kw)}&sort=date`,
  cardSel: ["div.srp-jobtuple-wrapper", "article.jobTuple", "div.cust-job-tuple"],
  titleSel: ["a.title", "a.jobTupleHeader-title", "h2 a"],
  companySel: ["a.comp-name", "a.subTitle", "span.comp-name"],
  locationSel: ["span.locWdth", "li.location", "span.loc-wrap"],
  linkSel: "a.title, h2 a",
  idFromUrl: /job-listings-[^/]*?-(\d{6,})/,
};

export const INDEED: BoardSpec = {
  name: "indeed",
  buildUrl: (kw, p) =>
    `https://in.indeed.com/jobs?q=${encodeURIComponent(kw)}&sort=date&fromage=7&start=${p * 10}`,
  cardSel: ["div.job_seen_beacon", "td.resultContent", "div[data-testid='slider_item']"],
  titleSel: ["h2.jobTitle span[title]", "h2.jobTitle", "a.jcs-JobTitle span"],
  companySel: ["span[data-testid='company-name']", "span.companyName"],
  locationSel: ["div[data-testid='text-location']", "div.companyLocation"],
  linkSel: "a.jcs-JobTitle, h2.jobTitle a",
  idFromUrl: /jk=([a-z0-9]+)/i,
};

export const INSTAHYRE: BoardSpec = {
  name: "instahyre",
  buildUrl: (kw) => `https://www.instahyre.com/search-jobs/?q=${encodeURIComponent(kw)}`,
  cardSel: ["div.job-listing", "div.opportunity-card", "div[ng-repeat*='job']"],
  titleSel: ["a.job-title", "h3", "div.title"],
  companySel: ["div.company-name", "span.company", "h4"],
  locationSel: ["div.location", "span.location"],
  idFromUrl: /\/jobs\/([a-z0-9-]+)/i,
};

export const CUTSHORT: BoardSpec = {
  name: "cutshort",
  buildUrl: (kw) => `https://cutshort.io/jobs?q=${encodeURIComponent(kw)}`,
  cardSel: ["div[class*='JobCard']", "div[class*='job-card']", "a[href*='/job/']"],
  titleSel: ["h3", "div[class*='title']", "h2"],
  companySel: ["div[class*='company']", "span[class*='company']"],
  locationSel: ["div[class*='location']", "span[class*='location']"],
  idFromUrl: /\/job\/([a-z0-9-]+)/i,
};
