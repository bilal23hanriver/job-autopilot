# job-autopilot

A review-then-apply job pipeline for React / Next.js / frontend roles.

It collects postings, scores them against your real profile, writes a tailored
resume and cover letter per role, fills the application form, and then **stops
and hands you the browser**. You click submit. Always.

---

## What it will and will not do

**Will**
- Pull postings from Greenhouse, Lever and Ashby public job APIs (no login, no terms risk)
- Read LinkedIn, Naukri, Indeed, Instahyre and Cutshort listings from your own signed-in session, at human pace
- Score every posting 0-100 against your skills, seniority and location targets, and show its reasoning
- Collapse the same role posted on several boards into one row
- Generate a per-role resume + cover letter, and list the JD requirements you **don't** meet
- Fill application forms, attach your resume, outline every required field it couldn't answer
- Track the pipeline and compute your real reply rate

**Will not**
- Click submit, pay, or confirm anything. Not once, not with a flag.
- Solve a CAPTCHA or get around a bot check. It stops and tells you.
- Claim a skill, metric, employer or date that isn't in `config/profile.json`.
- Bulk-blast. There is no "apply to 200 jobs" command, deliberately.

---

## The terms-of-service position, stated plainly

Greenhouse, Lever and Ashby publish their job boards as public JSON. Reading
them is unremarkable.

LinkedIn, Naukri, Indeed, Instahyre and Cutshort **restrict automated access in
their terms.** This tool reads those sites through your own logged-in browser
profile, at a randomised 2.5-6 second pace, listings only — no applying, no
messaging, no connection requests, no CAPTCHA solving. That is far gentler than
typical scraping, and it is still technically against their terms. Your account
is the one at risk. Three ways to reduce it:

- Set `JP_MAX_PAGES=1` and run once a day, not hourly.
- Disable the boards you care most about keeping: `"enabled": false` in `config/search.json`.
- Lean on the ATS sources. They're the lowest risk **and** historically the best reply rate, because you're applying directly rather than through an aggregator.

---

## Setup

```bash
npm install
npx playwright install chromium

cp .env.example .env          # optional, for LLM tailoring
# config/profile.json is already filled in from your resume - check it over
```

Put your resume PDF at the path named in `profile.assets.resumePdf`
(default `assets/Bilal-Mansuri-Frontend-Resume.pdf`).

### One-time sign-in

```bash
npm run jp -- login
```

Opens a real browser with a persistent profile. Sign in to LinkedIn, Naukri,
Instahyre and Cutshort by hand, then close the window. Those sessions are reused
by every later run. **You** type the passwords; the tool never sees them.

### Prune the company list

```bash
npm run jp -- verify
```

`config/companies.json` ships with **unverified guesses** at board slugs. This
probes each one and rewrites the file with only the live boards, reporting what
it dropped. Run it before trusting the list, and again whenever you add targets.

---

## Daily use

```bash
npm run daily                      # collect + digest
open output/digest-latest.html

npm run jp -- list                 # ranked new matches, with short ids
npm run jp -- tailor 6be507        # writes output/applications/<company>__<role>/
npm run jp -- apply 6be507         # opens + fills the form; you submit
npm run jp -- mark 6be507 applied
npm run jp -- status               # pipeline counts + real reply rate
```

Statuses: `new shortlisted tailored ready applied replied interview offer rejected skipped stale`

---

## The application pack

`npm run jp -- tailor <id>` writes three files:

| file | what it is |
|---|---|
| `resume.md` | your resume, bullets reordered and reworded for this JD |
| `cover-letter.md` | under 180 words, no flattery |
| `brief.md` | the score breakdown, JD terms you have, **and JD terms you don't** |

That last section is the point. It lists what the role asks for that isn't on
your profile, so you decide how to handle it. Nothing in the generated resume
claims any of it.

With `ANTHROPIC_API_KEY` set, tailoring rewrites bullets against the JD under a
hard instruction to invent nothing. Without a key it falls back to a
deterministic engine that **reorders your real bullets by JD overlap and
rewrites none of them** — weaker, but it cannot hallucinate.

---

## Tuning

`config/search.json`:

- `titles` / `titleBlocklist` — a blocklist hit scores the posting to zero
- `scoring.minScoreToSurface` (45) — raise it when the digest gets noisy
- `scoring.weights` — every score shows its reasons in the digest, so tune against real output
- `enabledLocationGroups` — currently `india`, `remoteIndia`, `remoteGlobal`, `relocation`
- `boards.<name>.enabled` — turn any source off

`config/profile.json`:
- `skills.negative` — terms that tank a role when they appear in the **title**
- `formAnswers` — question text to canned answer, used by autofill
- `compensation` — left blank on purpose, so autofill skips salary and flags it for you

---

## Known limits

- **Board slugs in `config/companies.json` are unverified guesses.** Run `verify`.
- **Scraper selectors drift.** Job boards reshuffle their DOM every few months.
  When a source reports 0, the selectors in `src/sources/genericBoard.ts` are the
  first thing to check — each board is a small data block, not bespoke code.
- **Dedupe keys on company + title, ignoring location.** Two genuinely different
  reqs with the same title in different cities collapse into one row. This is a
  deliberate trade: the same requisition cross-posted as "Remote - India",
  "Bengaluru" and "Bangalore" is far more common.
- **Indeed and Cutshort are the most fragile** — heavy bot detection and frequent
  markup changes.
- **No email/ATS reply tracking.** Status changes are manual.

---

## Tests

```bash
npm test
```

21 offline checks — scoring, year extraction, cross-board dedupe, merge
behaviour, gap detection, template tailoring, status transitions, digest
rendering. No network, no browser.
