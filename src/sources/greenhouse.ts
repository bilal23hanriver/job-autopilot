import { getJson, stripHtml, sleep } from "../util/http.js";
import { log } from "../util/log.js";
import type { RawJob } from "../types.js";

interface GhJob {
  id: number; title: string; updated_at?: string; absolute_url: string;
  location?: { name?: string }; content?: string;
}
interface GhResp { jobs?: GhJob[] }

export const greenhouseUrl = (board: string) =>
  `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs?content=true`;

export async function probeGreenhouse(board: string): Promise<boolean> {
  const r = await getJson<GhResp>(greenhouseUrl(board), 2);
  return Array.isArray(r?.jobs);
}

export async function fetchGreenhouse(boards: string[]): Promise<RawJob[]> {
  const out: RawJob[] = [];
  for (const board of boards) {
    const data = await getJson<GhResp>(greenhouseUrl(board));
    if (!data?.jobs) { log.warn(`greenhouse: no board "${board}"`); await sleep(300); continue; }
    for (const j of data.jobs) {
      out.push({
        source: "greenhouse",
        sourceId: `${board}:${j.id}`,
        title: j.title,
        company: board,
        location: j.location?.name ?? "",
        url: j.absolute_url,
        applyUrl: j.absolute_url,
        // Greenhouse double-encodes entities in `content`; strip twice.
        description: j.content ? stripHtml(stripHtml(j.content)) : undefined,
        postedAt: j.updated_at,
      });
    }
    log.ok(`greenhouse/${board}: ${data.jobs.length} postings`);
    await sleep(350);
  }
  return out;
}
