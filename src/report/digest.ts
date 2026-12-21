import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { Job } from "../types.js";
import { ROOT } from "../core/config.js";
import type { Db } from "../core/store.js";
import { all } from "../core/store.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] ?? c));

export function buildDigest(db: Db, minScore: number, perSource: Record<string, number>, failures: Record<string, string>): string {
  const jobs = all(db);
  const fresh = jobs
    .filter((j) => j.status === "new" && j.score >= minScore)
    .sort((a, b) => b.score - a.score);

  const counts = (s: string) => jobs.filter((j) => j.status === s).length;
  const band = (n: number) => (n >= 75 ? "hot" : n >= 60 ? "warm" : "cool");

  const row = (j: Job) => `
  <tr class="${band(j.score)}">
    <td class="score">${j.score}</td>
    <td><a href="${esc(j.url)}" target="_blank" rel="noopener">${esc(j.title)}</a>
        <div class="muted">${esc(j.company)} &middot; ${esc(j.location || "location not listed")}</div></td>
    <td class="src">${esc(j.source)}</td>
    <td class="why">${esc(j.scoreReasons.slice(0, 4).join(" &middot; ")).replace(/&amp;middot;/g, "&middot;")}</td>
    <td class="id"><code>${j.id.slice(0, 6)}</code></td>
  </tr>`;

  const failRows = Object.entries(failures).map(([k, v]) => `<li><b>${esc(k)}</b>: ${esc(v)}</li>`).join("");
  const srcRows = Object.entries(perSource).map(([k, v]) =>
    `<li><b>${esc(k)}</b>: ${v}${v === 0 ? ' <span class="warn">(returned nothing - check login or selectors)</span>' : ""}</li>`).join("");

  return `<!doctype html><meta charset="utf-8"><title>Job digest ${new Date().toISOString().slice(0, 10)}</title>
<style>
 :root{color-scheme:light dark}
 body{font:15px/1.5 ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:32px;max-width:1100px}
 h1{font-size:22px;margin:0 0 4px} h2{font-size:15px;margin:28px 0 8px;text-transform:uppercase;letter-spacing:.06em;opacity:.6}
 .pills{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0 4px}
 .pill{border:1px solid currentColor;border-radius:999px;padding:3px 11px;font-size:12px;opacity:.8}
 table{border-collapse:collapse;width:100%;margin-top:8px;font-size:14px}
 th,td{text-align:left;padding:9px 10px;border-bottom:1px solid rgba(128,128,128,.25);vertical-align:top}
 th{font-size:11px;text-transform:uppercase;letter-spacing:.06em;opacity:.55}
 .score{font-variant-numeric:tabular-nums;font-weight:650;width:48px}
 tr.hot .score{color:#15803d} tr.warm .score{color:#a16207} tr.cool .score{opacity:.6}
 .muted{opacity:.6;font-size:13px;margin-top:2px} .src{opacity:.6;font-size:12px;width:80px}
 .why{opacity:.65;font-size:12px;max-width:330px} .id{font-size:12px;opacity:.5;width:70px}
 a{color:inherit} ul{margin:6px 0;padding-left:20px;font-size:13px} .warn{color:#b45309}
 .empty{opacity:.6;padding:18px 0}
</style>
<h1>Job digest &mdash; ${new Date().toLocaleDateString("en-IN", { dateStyle: "medium" })}</h1>
<div class="pills">
  <span class="pill">${fresh.length} new &ge; ${minScore}</span>
  <span class="pill">${counts("applied")} applied</span>
  <span class="pill">${counts("interview")} interview</span>
  <span class="pill">${counts("rejected")} rejected</span>
  <span class="pill">${jobs.length} tracked</span>
</div>
<h2>New matches</h2>
${fresh.length ? `<table><tr><th>Score</th><th>Role</th><th>Source</th><th>Why</th><th>ID</th></tr>${fresh.map(row).join("")}</table>`
  : `<p class="empty">Nothing new above the threshold this run.</p>`}
<h2>Collected per source</h2><ul>${srcRows || "<li>no sources ran</li>"}</ul>
${failRows ? `<h2>Sources that failed</h2><ul>${failRows}</ul>` : ""}
<h2>Next</h2>
<ul>
 <li><code>npm run jp -- tailor &lt;id&gt;</code> &mdash; build a tailored pack</li>
 <li><code>npm run jp -- apply &lt;id&gt;</code> &mdash; open and autofill; you click submit</li>
 <li><code>npm run jp -- mark &lt;id&gt; applied</code> &mdash; update the tracker</li>
</ul>`;
}

export function writeDigest(html: string): string {
  const dir = resolve(ROOT, "output");
  mkdirSync(dir, { recursive: true });
  const p = resolve(dir, `digest-${new Date().toISOString().slice(0, 10)}.html`);
  writeFileSync(p, html);
  writeFileSync(resolve(dir, "digest-latest.html"), html);
  return p;
}
