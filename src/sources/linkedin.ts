import type { Page } from "playwright";
import type { RawJob, SearchConfig } from "../types.js";
import { openContext, gotoQuiet, isWalled, pace } from "./browser.js";
import { env } from "../core/config.js";
import { log } from "../util/log.js";

/**
 * Reads the LinkedIn job search results you would see yourself, from your own
 * signed-in session, at human pace. It collects listings only - it never
 * applies, never messages, never connects. LinkedIn's terms restrict automated
 * access; this is a convenience reader over your own account and you are
 * accepting that risk. If a bot check appears we stop rather than solve it.
 */
export async function fetchLinkedIn(cfg: SearchConfig): Promise<RawJob[]> {
  const board = cfg.boards.linkedin;
  if (!board?.enabled) return [];
  const keywords = board.keywords ?? ["react developer"];
  const geoIds = board.geoIds ?? [];
  const out: RawJob[] = [];

  const ctx = await openContext(true);
  try {
    const page = await ctx.newPage();
    for (const kw of keywords) {
      for (const geo of geoIds.length ? geoIds : [""]) {
        for (let p = 0; p < env.maxPages(); p++) {
          const params = new URLSearchParams({
            keywords: kw, start: String(p * 25), f_TPR: "r604800", sortBy: "DD",
          });
          if (geo) params.set("geoId", geo);
          const url = `https://www.linkedin.com/jobs/search/?${params}`;
          if (!(await gotoQuiet(page, url))) break;

          const wall = await isWalled(page, "linkedin");
          if (wall) { log.warn(`linkedin: ${wall} - stopping this source. Run \`jp login\` and sign in by hand.`); return out; }

          const cards = await scrapeCards(page);
          if (!cards.length) break;
          out.push(...cards);
          log.ok(`linkedin "${kw}" page ${p + 1}: ${cards.length}`);
          await pace();
        }
      }
    }
  } finally {
    await ctx.close();
  }
  return out;
}

async function scrapeCards(page: Page): Promise<RawJob[]> {
  await page.waitForSelector("li:has(a[href*='/jobs/view/'])", { timeout: 15_000 }).catch(() => {});
  return page.evaluate(() => {
    const seen = new Set<string>();
    const rows: Array<Record<string, string>> = [];
    document.querySelectorAll("a[href*='/jobs/view/']").forEach((a) => {
      const href = (a as HTMLAnchorElement).href.split("?")[0] ?? "";
      const m = href.match(/\/jobs\/view\/(\d+)/);
      if (!m?.[1] || seen.has(m[1])) return;
      seen.add(m[1]);
      const card = a.closest("li") ?? a.parentElement;
      const txt = (sel: string) => (card?.querySelector(sel) as HTMLElement | null)?.innerText?.trim() ?? "";
      rows.push({
        id: m[1],
        url: href,
        title: (a as HTMLElement).innerText.trim().split("\n")[0] ?? "",
        company: txt("[class*='subtitle']") || txt("[class*='company']"),
        location: txt("[class*='location']") || txt("[class*='caption']"),
        posted: (card?.querySelector("time") as HTMLTimeElement | null)?.dateTime ?? "",
      });
    });
    return rows;
  }).then((rows) =>
    rows
      .filter((r) => r.title && r.company)
      .map<RawJob>((r) => ({
        source: "linkedin",
        sourceId: r.id ?? "",
        title: r.title ?? "",
        company: r.company ?? "",
        location: r.location ?? "",
        url: r.url ?? "",
        postedAt: r.posted || undefined,
      })),
  );
}
