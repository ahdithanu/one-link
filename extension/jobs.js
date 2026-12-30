// Which job is this page, and what are its age and pay? No One Link request happens here: the facts
// come from the job site itself. Kept free of page code so test/extension.test.ts can run it.
(() => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const ORG = /^[a-z0-9][a-z0-9._-]{0,79}$/;

  // Returns the same ids lib/ats.ts accepts, or null when the page isn't a single job.
  function jobFromUrl(href) {
    const url = new URL(href);
    const parts = url.pathname.toLowerCase().split("/").filter(Boolean);
    if (!ORG.test(parts[0] ?? "")) return null;
    if (/^(job-)?boards\.(eu\.)?greenhouse\.io$/.test(url.hostname) && parts[1] === "jobs" && /^\d{1,20}$/.test(parts[2] ?? ""))
      return { id: `gh-${parts[0]}-${parts[2]}`, ats: "greenhouse", org: parts[0], job: parts[2] };
    if (url.hostname === "jobs.ashbyhq.com" && UUID.test(parts[1] ?? ""))
      return { id: `ab-${parts[0]}-${parts[1]}`, ats: "ashby", org: parts[0], job: parts[1], applying: parts[2] === "application" };
    return null;
  }

  function money(n, currency) {
    try {
      return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(n);
    } catch {
      return `${currency} ${Math.round(n)}`;
    }
  }
  function payRange(min, max, currency, unit) {
    if (!min || !max) return null;
    const per = unit && unit !== "YEAR" ? ` per ${unit.toLowerCase()}` : "";
    return (min === max ? money(min, currency) : `${money(min, currency)} to ${money(max, currency)}`) + per;
  }

  function factsFromGreenhouse(d) {
    const p = d.pay_input_ranges?.[0];
    return { posted: d.first_published ?? null, pay: p ? payRange(p.min_cents / 100, p.max_cents / 100, p.currency_type || "USD") : null };
  }
  function factsFromAshby(d) {
    const v = d.baseSalary?.value;
    return { posted: d.datePosted ?? null, pay: v ? payRange(v.minValue, v.maxValue, d.baseSalary.currency || "USD", v.unitText) : null };
  }

  function ageDays(posted, now = Date.now()) {
    const t = Date.parse(posted ?? "");
    return Number.isNaN(t) ? null : Math.max(0, Math.floor((now - t) / 86_400_000));
  }

  globalThis.OneLinkJobs = { jobFromUrl, factsFromGreenhouse, factsFromAshby, ageDays };
})();
