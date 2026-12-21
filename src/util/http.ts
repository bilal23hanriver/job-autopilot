import { log } from "./log.js";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

export const sleep = (ms: number): Promise<void> =>
  new Promise<void>((r) => { setTimeout(r, ms); });

export function jitter(minMs = 2500, maxMs = 6000): Promise<void> {
  return sleep(Math.floor(minMs + Math.random() * (maxMs - minMs)));
}

/** GET JSON with retry + backoff. Returns null on 404 or exhausted retries. */
export async function getJson<T>(url: string, tries = 3): Promise<T | null> {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 404) return null;
      if (res.status === 429 || res.status >= 500) {
        await sleep(1500 * (i + 1) ** 2);
        continue;
      }
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch (err) {
      if (i === tries - 1) {
        log.warn(`fetch failed ${url}: ${(err as Error).message}`);
        return null;
      }
      await sleep(1200 * (i + 1));
    }
  }
  return null;
}

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(p|div|li|br|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
