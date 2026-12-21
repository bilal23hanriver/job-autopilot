export type SourceName =
  | "greenhouse" | "lever" | "ashby"
  | "linkedin" | "naukri" | "indeed" | "instahyre" | "cutshort";

export type JobStatus =
  | "new" | "shortlisted" | "tailored" | "ready"
  | "applied" | "replied" | "interview" | "offer"
  | "rejected" | "skipped" | "stale";

export interface RawJob {
  source: SourceName;
  sourceId: string;
  title: string;
  company: string;
  location: string;
  url: string;
  description?: string;
  postedAt?: string;
  remote?: boolean;
  /** ATS form host, when the source exposes one directly. */
  applyUrl?: string;
}

export interface Job extends RawJob {
  id: string;
  score: number;
  scoreReasons: string[];
  status: JobStatus;
  firstSeen: string;
  lastSeen: string;
  appliedAt?: string;
  notes?: string;
  tailoredResumePath?: string;
  coverLetterPath?: string;
  /** Questions autofill could not answer; you fill these in the browser. */
  unansweredFields?: string[];
}

export interface Profile {
  identity: Record<string, string>;
  work: Record<string, unknown>;
  compensation: Record<string, string>;
  skills: {
    core: string[]; secondary: string[]; tooling: string[];
    learning: string[]; negative: string[];
  };
  experience: Array<{
    company: string; title: string; start: string; end: string;
    current: boolean; stack: string[]; bullets: string[];
  }>;
  projects: Array<{ name: string; stack: string; blurb: string }>;
  education: Array<Record<string, string>>;
  assets: { resumePdf: string; resumeDocx: string };
  formAnswers: Record<string, string>;
}

export interface SearchConfig {
  titles: string[];
  titleBlocklist: string[];
  seniorityFloorYears: number;
  seniorityCeilingYears: number;
  locations: Record<string, string[]>;
  enabledLocationGroups: string[];
  boards: Record<string, {
    enabled: boolean; requiresLogin?: boolean;
    keywords?: string[]; geoIds?: string[]; domain?: string;
  }>;
  scoring: {
    minScoreToSurface: number;
    minScoreToAutoTailor: number;
    requireTitleRelevance?: boolean;
    offTitleCap?: number;
    weights: Record<string, number>;
  };
  maxTailorPerRun: number;
  postingMaxAgeDays: number;
}

export interface Companies {
  greenhouse: string[];
  lever: string[];
  ashby: string[];
  [k: string]: unknown;
}
