import { getJson, stripHtml, sleep } from "../util/http.js";
import { log } from "../util/log.js";
import type { RawJob } from "../types.js";

interface LvJob {
  id: string; text: string; hostedUrl: string; applyUrl?: string;
  createdAt?: number; descriptionPlain?: string; description?: string;
  categories?: { location?: string; team?: string; commitment?: string };
  workplaceType?: string;
}

export const leverUrl = (c: string) =>
  `https://api.lever.co/v0/postings/${encodeURIComponent(c)}?mode=json`;

export async function probeLever(company: string): Promise<boolean> {
  const r = await getJson<LvJob[]>(leverUrl(company), 2);
  return Array.isArray(r);
}

export async function fetchLever(companies: string[]): Promise<RawJob[]> {
  const out: RawJob[] = [];
  for (const company of companies) {
    const data = await getJson<LvJob[]>(leverUrl(company));
    if (!Array.isArray(data)) { log.warn(`lever: no board "${company}"`); await sleep(300); continue; }
    for (const j of data) {
      const loc = j.categories?.location ?? "";
      out.push({
        source: "lever",
        sourceId: `${company}:${j.id}`,
        title: j.text,
        company,
        location: j.workplaceType === "remote" ? `Remote - ${loc}` : loc,
        url: j.hostedUrl,
        applyUrl: j.applyUrl ?? `${j.hostedUrl}/apply`,
        description: j.descriptionPlain ?? (j.description ? stripHtml(j.description) : undefined),
        postedAt: j.createdAt ? new Date(j.createdAt).toISOString() : undefined,
        remote: j.workplaceType === "remote",
      });
    }
    log.ok(`lever/${company}: ${data.length} postings`);
    await sleep(350);
  }
  return out;
}
