import "./helpers";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { NextRequest } from "next/server";
import { OPTIONS, POST } from "@/app/api/job-brief/route";
import { POST as eventPOST } from "@/app/api/event/route";
import { fromAshby, fromGreenhouse, getAtsJob, parseAtsId } from "@/lib/ats";
import { bundled, type Brief } from "@/lib/data";
import { jobPosting } from "@/lib/fetch-post";
import { lookupJobBrief, writeJobBrief } from "@/lib/network";
import "../extension/jobs.js";
import { offlineNetwork } from "./helpers";

type Jobs = {
  jobFromUrl: (href: string) => { id: string; applying?: boolean } | null;
  factsFromGreenhouse: (d: unknown) => { posted: string | null; pay: string | null };
  factsFromAshby: (d: unknown) => { posted: string | null; pay: string | null };
  ageDays: (posted: string | null, now?: number) => number | null;
};
const ext = (globalThis as unknown as { OneLinkJobs: Jobs }).OneLinkJobs;
const UUID = "a6f959cb-1076-40d5-bfd1-7293cc77826b";
const long = "You will own the pipeline from first call to signed contract. ".repeat(6);

describe("job ids", () => {
  it("the extension builds ids the server accepts, from every supported page address", () => {
    for (const [url, id] of [
      ["https://job-boards.greenhouse.io/vercel/jobs/6231864004?gh_src=x#app", "gh-vercel-6231864004"],
      ["https://boards.greenhouse.io/Vercel/jobs/6231864004", "gh-vercel-6231864004"],
      ["https://job-boards.eu.greenhouse.io/tavily/jobs/4936043101?gh_jid=4936043101", "gh-tavily-4936043101"],
      ["https://boards.eu.greenhouse.io/tavily/jobs/4936043101", "gh-tavily-4936043101"],
      [`https://jobs.ashbyhq.com/Ramp/${UUID}`, `ab-ramp-${UUID}`],
      [`https://jobs.ashbyhq.com/foo-bar.io/${UUID}/application`, `ab-foo-bar.io-${UUID}`],
    ]) {
      const got = ext.jobFromUrl(url);
      assert.equal(got?.id, id);
      assert.equal(parseAtsId(id)?.id, id);
    }
    assert.equal(ext.jobFromUrl(`https://jobs.ashbyhq.com/ramp/${UUID}/application`)?.applying, true);
  });

  it("pages that aren't one job, and other sites, give no id", () => {
    for (const url of ["https://job-boards.greenhouse.io/vercel", "https://jobs.ashbyhq.com/ramp", "https://jobs.ashbyhq.com/ramp/not-a-uuid", `https://jobs.ashbyhq.com.evil.test/ramp/${UUID}`, "https://job-boards.greenhouse.io/%2e%2e%2fx/jobs/1", "https://job-boards.eu.greenhouse.io.evil.test/x/jobs/1", "https://job-boards.evil.greenhouse.io/x/jobs/1"])
      assert.equal(ext.jobFromUrl(url), null, url);
  });

  it("the server refuses ids that could change the address it fetches", () => {
    for (const id of ["gh-../x-1", "gh-a/b-1", "gh-a?b-1", "gh-a@evil.test-1x", "gh-vercel-abc", "ab-ramp-123", `ab-..-${UUID}`, "gh--1", ""]) assert.equal(parseAtsId(id), null, id);
  });
});

describe("what the extension can do", () => {
  const read = (f: string) => readFileSync(new URL(`../extension/${f}`, import.meta.url), "utf8");

  it("asks for no permissions, and runs only on the job sites", () => {
    const m = JSON.parse(read("manifest.json"));
    for (const k of ["permissions", "host_permissions", "optional_permissions", "background", "externally_connectable", "web_accessible_resources"]) assert.equal(m[k], undefined, k);
    for (const url of m.content_scripts[0].matches) assert.match(url, /^https:\/\/((job-)?boards\.(eu\.)?greenhouse\.io|jobs\.ashbyhq\.com)\/\*$/);
  });

  it("never sends the page address or cookies to One Link, and never writes HTML", () => {
    const card = read("card.js");
    const call = card.slice(card.indexOf("/api/job-brief"), card.indexOf("signal: AbortSignal"));
    assert.match(call, /credentials: "omit"/);
    assert.match(call, /referrerPolicy: "no-referrer"/);
    assert.doesNotMatch(card, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  });
});

describe("reading posts", () => {
  const gh = parseAtsId("gh-acme-42")!;
  const ab = parseAtsId(`ab-acme-${UUID}`)!;

  it("Greenhouse: decodes the escaped description and reads pay in its own currency", () => {
    const job = fromGreenhouse(gh, {
      title: "Account Executive", company_name: "Acme", first_published: "2024-12-20T13:53:38-05:00", location: { name: "Berlin" },
      content: "&lt;p&gt;You&amp;rsquo;ll sell R&amp;amp;D tools.&lt;/p&gt;&lt;script&gt;x()&lt;/script&gt;",
      pay_input_ranges: [{ min_cents: 9000000, max_cents: 12000000, currency_type: "EUR" }],
    });
    assert.match(job.description_text!, /You\u2019ll sell R&D tools\./);
    assert.doesNotMatch(job.description_text!, /<|x\(\)/);
    assert.equal(job.pay_text, "€90,000 to €120,000, as posted");
    assert.equal(job.url, "https://job-boards.greenhouse.io/acme/jobs/42");
  });

  it("Greenhouse EU: links to the EU board, and only the region comes from the response", () => {
    const url = (absolute_url: string) => fromGreenhouse(gh, { title: "x", absolute_url }).url;
    assert.equal(url("https://job-boards.eu.greenhouse.io/other/jobs/9"), "https://job-boards.eu.greenhouse.io/acme/jobs/42");
    assert.equal(url("https://job-boards.eu.greenhouse.io.evil.test/x"), "https://job-boards.greenhouse.io/acme/jobs/42");
  });

  it("Ashby: reads the job data in the page", () => {
    const html = `<script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: "Growth Lead", description: "<p>Hi</p>", datePosted: "2026-12-19", hiringOrganization: { name: "Acme" }, jobLocationType: "TELECOMMUTE", baseSalary: { currency: "GBP", value: { minValue: 92000, maxValue: 126000, unitText: "YEAR" } } })}</script>`;
    const job = fromAshby(ab, jobPosting(html)!);
    assert.equal(job.pay_text, "£92,000 to £126,000, as posted");
    assert.equal(job.published_at, "2026-12-19");
    assert.equal(job.workplace_type, "remote");
  });

  it("no pay field is said plainly, not called unpaid", () => {
    assert.equal(fromGreenhouse(gh, { title: "x" }).pay_text, "No separate pay field. Check the post.");
  });

  it("a missing job or a failed fetch is null, never a throw", async () => {
    const down = { getJson: async () => { throw new Error("404"); }, getHtml: async () => null };
    assert.equal(await getAtsJob(gh, down), null);
    assert.equal(await getAtsJob(ab, down), null);
    assert.equal(await getAtsJob(ab, { ...down, getHtml: async () => "<h1>Not found</h1>" }), null);
  });

  it("the card's facts match", () => {
    assert.deepEqual(ext.factsFromAshby({ datePosted: "2026-12-19", baseSalary: { currency: "GBP", value: { minValue: 92000, maxValue: 126000, unitText: "YEAR" } } }), { posted: "2026-12-19", pay: "£92,000 to £126,000" });
    assert.deepEqual(ext.factsFromGreenhouse({ first_published: null }), { posted: null, pay: null });
    assert.equal(ext.ageDays("2026-12-19", Date.parse("2026-12-29T12:00:00Z")), 10);
    assert.equal(ext.ageDays(null), null);
  });
});

describe("briefs for Greenhouse and Ashby jobs", () => {
  const brief: Brief = { need: "n", evidence: "", build: { title: "t", pitch: "p" }, plan: [], good: [], avoid: "a", opener: "o" };

  it("writes from the post the server fetched, saves it once, and shares it", async () => {
    const saved = new Map<string, any>();
    let calls = 0;
    const deps = offlineNetwork({
      getAts: async (ref) => fromGreenhouse(ref, { title: "AE", company_name: "Acme", content: long }),
      hasKey: () => true,
      generate: async (post) => (calls++, assert.match(post, /signed contract/), brief),
      loadSaved: async (id) => saved.get(id) ?? null,
      save: async (s) => void saved.set(s.role.id, s),
    });
    const found = await lookupJobBrief("GH-acme-7001", bundled, deps);
    assert.equal(found.kind, "new");
    if (found.kind !== "new") return;
    const [a, b] = await Promise.all([writeJobBrief(found.job, deps), writeJobBrief(found.job, deps)]);
    assert.ok("brief" in a && "brief" in b);
    assert.equal(calls, 1);
    assert.equal((await lookupJobBrief("gh-acme-7001", bundled, deps)).kind, "saved");
    assert.equal(saved.get("gh-acme-7001").role.payText, "No separate pay field. Check the post.");
  });

  it("a job that can't be read is missing", async () => {
    assert.equal((await lookupJobBrief("gh-acme-7002", bundled, offlineNetwork({ getAts: async () => null }))).kind, "missing");
  });
});

describe("/api/job-brief from the extension", () => {
  const req = (origin: string, method = "POST") =>
    new NextRequest("http://localhost/api/job-brief", { method, headers: { origin, "x-real-ip": "203.0.113.90" }, ...(method === "POST" && { body: JSON.stringify({ id: "nope" }) }) });

  it("lets only the job sites read the answer, errors included", async () => {
    for (const o of ["https://job-boards.greenhouse.io", "https://boards.greenhouse.io", "https://job-boards.eu.greenhouse.io", "https://boards.eu.greenhouse.io", "https://jobs.ashbyhq.com"]) {
      assert.equal(OPTIONS(req(o, "OPTIONS")).headers.get("access-control-allow-origin"), o);
      const res = await POST(req(o));
      assert.equal(res.status, 404);
      assert.equal(res.headers.get("access-control-allow-origin"), o);
    }
    for (const o of ["https://evil.test", "http://jobs.ashbyhq.com", "null"]) {
      assert.equal(OPTIONS(req(o, "OPTIONS")).headers.get("access-control-allow-origin"), null);
      assert.equal((await POST(req(o))).headers.get("access-control-allow-origin"), null);
    }
  });

  it("browsers can't record extension briefs themselves", async () => {
    const res = await eventPOST(new NextRequest("http://localhost/api/event", { method: "POST", body: JSON.stringify({ name: "extension_brief", source: "extension" }) }));
    assert.equal(res.status, 400);
  });
});
