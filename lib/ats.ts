// Public job posts on Greenhouse and Ashby, for the Chrome extension (extension/). A job is named by
// an id built from its page URL: gh-<board>-<number> or ab-<org>-<uuid>. The extension sends only
// that id. The post is always fetched here, from a fixed host, so a caller can't choose the address
// or plant text in a brief that other people will see.
import { fetchHtml, jobPosting, toText, type JobPosting } from "./fetch-post";
import type { Job } from "./refresh";

export type AtsRef = { id: string; ats: "greenhouse" | "ashby"; org: string; job: string };
export type AtsJob = Job & { pay_text: string };

const MAX_TEXT = 20_000;
const GH = /^gh-([a-z0-9][a-z0-9._-]{0,79})-(\d{1,20})$/;
const ASHBY = /^ab-([a-z0-9][a-z0-9._-]{0,79})-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

// Both sites ignore case in the company name, so ids are lowercase and one job has one id.
export function parseAtsId(raw: string): AtsRef | null {
  const id = raw.toLowerCase();
  const gh = GH.exec(id);
  if (gh) return { id, ats: "greenhouse", org: gh[1], job: gh[2] };
  const ab = ASHBY.exec(id);
  if (ab) return { id, ats: "ashby", org: ab[1], job: ab[2] };
  return null;
}

export type AtsDeps = {
  getJson: (url: string) => Promise<unknown>;
  getHtml: (url: string) => Promise<string | null>;
};

export const defaultAtsDeps: AtsDeps = {
  getJson: async (url) => {
    const res = await fetch(url, { headers: { "user-agent": "one-link" }, signal: AbortSignal.timeout(8000), cache: "no-store", redirect: "error" });
    if (!res.ok) throw new Error(`${res.status} from Greenhouse`);
    return res.json();
  },
  getHtml: fetchHtml,
};

const money = (n: number, currency: string) => {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(n);
  } catch {
    return `${currency} ${Math.round(n)}`;
  }
};
const range = (min: number, max: number, currency: string) => (min === max ? money(min, currency) : `${money(min, currency)} to ${money(max, currency)}`);

export type GreenhouseJob = {
  absolute_url?: string;
  title?: string;
  company_name?: string;
  first_published?: string | null;
  location?: { name?: string } | null;
  content?: string;
  pay_input_ranges?: { min_cents?: number; max_cents?: number; currency_type?: string }[];
};

const base = { function: null, comp_min: null, comp_max: null, stealth: false, status: "open" } as const;
const post = (title = "", company = "", html = "") => `${title}\n${company}\n${toText(html)}`.slice(0, MAX_TEXT);

export function fromGreenhouse(ref: AtsRef, d: GreenhouseJob): AtsJob {
  const pay = d.pay_input_ranges?.[0];
  // `content` is HTML that has itself been escaped, so it is unescaped once before the tags come out.
  const html = (d.content ?? "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  return {
    ...base,
    id: ref.id,
    title: d.title ?? "",
    company: d.company_name ?? ref.org,
    // Built here, not taken from the response, so the link on our page always goes to the job board.
    // One API serves both regions, and the response only decides which of the two fixed hosts to use.
    url: `https://job-boards.${/^https:\/\/(job-)?boards\.eu\.greenhouse\.io\//.test(d.absolute_url ?? "") ? "eu." : ""}greenhouse.io/${ref.org}/jobs/${ref.job}`,
    location: d.location?.name ?? null,
    workplace_type: null,
    published_at: d.first_published ?? null,
    description_text: post(d.title, d.company_name, html),
    pay_text: pay?.min_cents && pay.max_cents ? `${range(pay.min_cents / 100, pay.max_cents / 100, pay.currency_type ?? "USD")}, as posted` : "No separate pay field. Check the post.",
  };
}

export function fromAshby(ref: AtsRef, p: JobPosting): AtsJob {
  const v = p.baseSalary?.value;
  const place = p.jobLocation?.address;
  const per = v?.unitText && v.unitText !== "YEAR" ? ` per ${v.unitText.toLowerCase()}` : "";
  return {
    ...base,
    id: ref.id,
    title: p.title ?? "",
    company: p.hiringOrganization?.name ?? ref.org,
    url: `https://jobs.ashbyhq.com/${ref.org}/${ref.job}`,
    location: [...new Set([place?.addressLocality, place?.addressRegion, place?.addressCountry].filter(Boolean))].join(", ") || null,
    workplace_type: p.jobLocationType === "TELECOMMUTE" ? "remote" : null,
    published_at: p.datePosted ?? null,
    description_text: post(p.title, p.hiringOrganization?.name, p.description),
    pay_text: v?.minValue && v.maxValue ? `${range(v.minValue, v.maxValue, p.baseSalary?.currency ?? "USD")}${per}, as posted` : "No separate pay field. Check the post.",
  };
}

// Null when the job is gone, the site didn't answer, or the page isn't a job post.
export async function getAtsJob(ref: AtsRef, deps: AtsDeps = defaultAtsDeps): Promise<AtsJob | null> {
  try {
    if (ref.ats === "greenhouse") {
      const d = (await deps.getJson(`https://boards-api.greenhouse.io/v1/boards/${ref.org}/jobs/${ref.job}?pay_transparency=true`)) as GreenhouseJob;
      return d?.title ? fromGreenhouse(ref, d) : null;
    }
    const html = await deps.getHtml(`https://jobs.ashbyhq.com/${ref.org}/${ref.job}`);
    const posting = html ? jobPosting(html) : null;
    return posting?.title ? fromAshby(ref, posting) : null;
  } catch {
    return null;
  }
}
