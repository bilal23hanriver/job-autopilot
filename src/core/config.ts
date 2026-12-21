import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import type { Profile, SearchConfig, Companies } from "../types.js";

export const ROOT = process.cwd();
const read = <T>(p: string): T => JSON.parse(readFileSync(resolve(ROOT, p), "utf8")) as T;

export function loadProfile(): Profile {
  const p = resolve(ROOT, "config/profile.json");
  if (!existsSync(p)) {
    throw new Error("config/profile.json missing. Copy config/profile.example.json and fill it in.");
  }
  return read<Profile>("config/profile.json");
}
export const loadSearch = () => read<SearchConfig>("config/search.json");
export const loadCompanies = () => read<Companies>("config/companies.json");

export const env = {
  apiKey: () => process.env.ANTHROPIC_API_KEY?.trim() || "",
  model: () => process.env.JP_MODEL?.trim() || "claude-sonnet-4-5",
  minDelay: () => Number(process.env.JP_MIN_DELAY_MS ?? 2500),
  maxDelay: () => Number(process.env.JP_MAX_DELAY_MS ?? 6000),
  maxPages: () => Number(process.env.JP_MAX_PAGES ?? 3),
};
