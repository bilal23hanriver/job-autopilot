import { getJson, stripHtml, sleep } from "../util/http.js";
import { log } from "../util/log.js";
import type { RawJob } from "../types.js";

interface AsJob {
  id: string; title: string; location?: string; jobUrl?: string;
  applyUrl?: string; publishedAt?: string; isRemote?: boolean;
  descriptionPlain?: string; descriptionHtml?: string; employmentType?: string;
}
interface AsResp { jobs?: AsJob[] }

export const ashbyUrl = (org: string) =>
  `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(org)}`;

export async function probeAshby(org: string): Promise<boolean> {
  const r = await getJson<AsResp>(ashbyUrl(org), 2);
  return Array.isArray(r?.jobs);
}

export async function fetchAshby(orgs: string[]): Promise<RawJob[]> {
  const out: RawJob[] = [];
  for (const org of orgs) {
    const data = await getJson<AsResp>(ashbyUrl(org));
    if (!data?.jobs) { log.warn(`ashby: no board "${org}"`); await sleep(300); continue; }
    for (const j of data.jobs) {
      out.push({
        source: "ashby",
        sourceId: `${org}:${j.id}`,
        title: j.title,
        company: org,
        location: j.isRemote ? `Remote - ${j.location ?? ""}`.trim() : (j.location ?? ""),
        url: j.jobUrl ?? j.applyUrl ?? "",
        applyUrl: j.applyUrl ?? j.jobUrl,
        description: j.descriptionPlain ?? (j.descriptionHtml ? stripHtml(j.descriptionHtml) : undefined),
        postedAt: j.publishedAt,
        remote: j.isRemote,
      });
    }
    log.ok(`ashby/${org}: ${data.jobs.length} postings`);
    await sleep(350);
  }
  return out;
}
