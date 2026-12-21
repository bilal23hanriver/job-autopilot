import type { RawJob, SearchConfig, Companies } from "../types.js";
import { fetchGreenhouse } from "./greenhouse.js";
import { fetchLever } from "./lever.js";
import { fetchAshby } from "./ashby.js";
import { fetchLinkedIn } from "./linkedin.js";
import { fetchGenericBoard, NAUKRI, INDEED, INSTAHYRE, CUTSHORT } from "./genericBoard.js";
import { log } from "../util/log.js";

export interface CollectReport {
  jobs: RawJob[];
  perSource: Record<string, number>;
  failures: Record<string, string>;
}

export async function collectAll(cfg: SearchConfig, companies: Companies): Promise<CollectReport> {
  const jobs: RawJob[] = [];
  const perSource: Record<string, number> = {};
  const failures: Record<string, string> = {};

  const run = async (name: string, fn: () => Promise<RawJob[]>) => {
    if (cfg.boards[name]?.enabled === false) { log.info(`${name}: disabled in search.json`); return; }
    log.step(`collecting: ${name}`);
    try {
      const r = await fn();
      jobs.push(...r);
      perSource[name] = r.length;
    } catch (e) {
      // One broken board must never sink the whole run.
      failures[name] = (e as Error).message;
      perSource[name] = 0;
      log.error(`${name} failed: ${(e as Error).message}`);
    }
  };

  // Public ATS APIs first: no login, no terms risk, best reply rates.
  await run("greenhouse", () => fetchGreenhouse(companies.greenhouse ?? []));
  await run("lever", () => fetchLever(companies.lever ?? []));
  await run("ashby", () => fetchAshby(companies.ashby ?? []));

  // Logged-in boards after, at human pace.
  await run("linkedin", () => fetchLinkedIn(cfg));
  await run("naukri", () => fetchGenericBoard(NAUKRI, cfg));
  await run("indeed", () => fetchGenericBoard(INDEED, cfg));
  await run("instahyre", () => fetchGenericBoard(INSTAHYRE, cfg));
  await run("cutshort", () => fetchGenericBoard(CUTSHORT, cfg));

  return { jobs, perSource, failures };
}
