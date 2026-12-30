// The card shown on a job page. All text from the job site or One Link is set with textContent, never
// as HTML, and the card lives in a closed shadow root so page styles and scripts stay out of it.
(() => {
  const ORIGIN = "https://one-link-eta.vercel.app";
  const TIMEOUT_MS = 75_000;
  const { jobFromUrl, factsFromGreenhouse, factsFromAshby, ageDays } = globalThis.OneLinkJobs;

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    .card, .tab { position: fixed; right: 16px; bottom: 16px; z-index: 2147483000; color: #15140f; font: 15px/1.45 system-ui, sans-serif; }
    .card { width: min(360px, calc(100vw - 32px)); max-height: min(640px, calc(100vh - 32px)); overflow-y: auto; background: #fbfaf6; border: 1.5px solid #15140f; border-radius: 8px; padding: 16px; box-shadow: 0 8px 28px rgb(0 0 0 / .16); }
    .top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
    .name { font-weight: 800; letter-spacing: -.02em; }
    button { font: inherit; cursor: pointer; }
    a:focus-visible, button:focus-visible { outline: 2px solid #1f4dff; outline-offset: 2px; }
    .hide { border: 0; background: none; color: #5f5c52; padding: 4px; }
    .tab { background: #15140f; color: #f3f1ea; border: 0; border-radius: 6px; padding: 10px 14px; font-weight: 700; }
    dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; }
    dt { color: #5f5c52; }
    .flag { background: #f6e7cf; color: #8a4b00; border-radius: 6px; padding: 8px 10px; margin-top: 10px; }
    .go { display: block; width: 100%; margin-top: 14px; border: 1.5px solid #15140f; border-radius: 6px; background: #15140f; color: #f3f1ea; padding: 10px 14px; font-weight: 700; text-align: center; text-decoration: none; }
    .go:hover { background: #1f4dff; border-color: #1f4dff; color: #fff; }
    .go:disabled { opacity: .55; cursor: wait; }
    .ghost { background: transparent; color: #15140f; }
    .note { color: #5f5c52; font-size: 13px; margin-top: 10px; }
    .error { color: #8a4b00; margin-top: 10px; }
    h2 { font-size: 21px; line-height: 1.15; font-weight: 800; letter-spacing: -.02em; margin: 14px 0 6px; }
    h3 { font-size: 13px; font-weight: 600; color: #5f5c52; margin: 14px 0 4px; }
    ol, ul { list-style: none; } li + li { margin-top: 6px; } li b { display: block; }
  `;

  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids.filter((k) => k !== null && k !== undefined));
    return n;
  };

  // Greenhouse has a public endpoint per job. Ashby puts the job's data in its own page, which is
  // fetched again because moving between jobs there doesn't reload it.
  async function loadFacts(job) {
    if (job.ats === "greenhouse") {
      const res = await fetch(`https://boards-api.greenhouse.io/v1/boards/${job.org}/jobs/${job.job}?pay_transparency=true`, { credentials: "omit" });
      if (!res.ok) throw new Error("no job");
      return factsFromGreenhouse(await res.json());
    }
    const res = await fetch(`https://jobs.ashbyhq.com/${job.org}/${job.job}`);
    const page = new DOMParser().parseFromString(await res.text(), "text/html");
    for (const s of page.querySelectorAll('script[type="application/ld+json"]')) {
      const d = JSON.parse(s.textContent);
      if (d["@type"] === "JobPosting") return factsFromAshby(d);
    }
    throw new Error("no job");
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // Sends only the job's id. Another person's request may already be writing this brief: wait for it.
  async function requestBrief(id, retries = 2) {
    let res;
    try {
      res = await fetch(`${ORIGIN}/api/job-brief`, {
        method: "POST",
        credentials: "omit",
        // Without this, a job site could make the browser send its full page address along.
        referrerPolicy: "no-referrer",
        headers: { "content-type": "application/json", "x-one-link-source": "extension" },
        body: JSON.stringify({ id }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new Error(err.name === "TimeoutError" ? "This is taking longer than usual. Try again in a minute." : "Couldn't reach One Link. Check your connection and try again.");
    }
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.brief) return data.brief;
    if (data.code === "brief_in_progress" && retries > 0) {
      await wait(3000);
      return requestBrief(id, retries - 1);
    }
    throw new Error(data.error || "Something went wrong. Try again.");
  }

  // A brief stays with this browser tab, so a refresh or Ashby's application page doesn't lose it.
  const kept = {
    get(id) {
      try {
        return JSON.parse(sessionStorage.getItem(`one-link:${id}`));
      } catch {
        return null;
      }
    },
    set(id, brief) {
      try {
        sessionStorage.setItem(`one-link:${id}`, JSON.stringify(brief));
      } catch {}
    },
  };

  function briefNodes(brief, id) {
    const copy = el("button", { className: "go ghost", type: "button", textContent: "Copy the first line" });
    copy.onclick = async () => {
      const ok = await navigator.clipboard.writeText(brief.opener).then(() => true, () => false);
      copy.textContent = ok ? "Copied" : "Couldn't copy. Select the text instead.";
      setTimeout(() => (copy.textContent = "Copy the first line"), 1800);
    };
    return [
      el("h2", { textContent: brief.build.title }),
      el("p", { textContent: brief.build.pitch }),
      el("h3", { textContent: "Your weekend" }),
      el("ol", {}, ...brief.plan.map((s) => el("li", {}, el("b", { textContent: s.when }), s.do))),
      el("h3", { textContent: "How this falls flat" }),
      el("p", { textContent: brief.avoid }),
      el("h3", { textContent: "The first line of your note" }),
      el("p", { textContent: brief.opener }),
      copy,
      el("a", { className: "go", href: `${ORIGIN}/j/${id}?utm_source=extension`, target: "_blank", rel: "noreferrer", textContent: "Open the full brief" }),
    ];
  }

  function mount(job) {
    const host = el("div", { id: "one-link-card" });
    const root = host.attachShadow({ mode: "closed" });
    const posted = el("dd", { textContent: "Checking…" });
    const pay = el("dd", { textContent: "Checking…" });
    const flag = el("p", { className: "flag", hidden: true });
    const go = el("button", { className: "go", type: "button", textContent: "What should I build for this?" });
    const status = el("p", { className: "note", textContent: "Clicking sends this job's ID to One Link. Nothing about you or your application is read." });
    const result = el("div", {});
    result.setAttribute("aria-live", "polite");
    const hide = el("button", { className: "hide", type: "button", textContent: "Hide" });
    const card = el("section", { className: "card" }, el("div", { className: "top" }, el("span", { className: "name", textContent: "One Link" }), hide), el("dl", {}, el("dt", { textContent: "Posted" }), posted, el("dt", { textContent: "Pay" }), pay), flag, go, status, result);
    card.setAttribute("aria-label", "One Link");
    const tab = el("button", { className: "tab", type: "button", textContent: "One Link" });
    const show = (open) => {
      card.hidden = !open;
      tab.hidden = open;
    };
    hide.onclick = () => (show(false), tab.focus());
    tab.onclick = () => (show(true), hide.focus());
    // Start folded on the application form, so the card never sits on top of it uninvited.
    show(!job.applying);
    root.append(el("style", { textContent: `${CSS} [hidden] { display: none !important; }` }), card, tab);
    document.documentElement.append(host);

    loadFacts(job).then(
      (f) => {
        const days = ageDays(f.posted);
        posted.textContent = days === null ? "Not stated" : days === 0 ? "Today" : `${days} day${days === 1 ? "" : "s"} ago`;
        pay.textContent = f.pay ?? "No separate pay field. Check the post.";
        flag.hidden = !(days > 90);
        flag.textContent = "This listing is over 90 days old. Check it's still open first.";
      },
      () => {
        posted.textContent = pay.textContent = "Couldn't check";
      },
    );

    const showBrief = (brief) => {
      result.replaceChildren(...briefNodes(brief, job.id));
      go.hidden = true;
      status.textContent = "Written by AI from the public job post. Check it before you rely on it.";
    };
    const before = kept.get(job.id);
    if (before) showBrief(before);

    go.onclick = async () => {
      go.disabled = true;
      go.textContent = "Working…";
      status.className = "note";
      const started = Date.now();
      const tick = () => {
        const s = Math.floor((Date.now() - started) / 1000);
        status.textContent = s < 3 ? "Reading the job post…" : `Writing your brief… ${s}s (usually 10 to 30s)`;
      };
      tick();
      const timer = setInterval(tick, 1000);
      try {
        const brief = await requestBrief(job.id);
        showBrief(brief);
        kept.set(job.id, brief);
      } catch (err) {
        status.className = "error";
        status.textContent = err.message;
        go.disabled = false;
        go.textContent = "Try again";
      } finally {
        clearInterval(timer);
      }
    };
    return { host, show };
  }

  // Ashby changes jobs without reloading the page, so watch the address.
  // Opening the application form for the same job only folds the card, so a brief isn't lost.
  let current = null;
  let card = null;
  function sync() {
    const job = jobFromUrl(location.href);
    if (job?.id === current?.id) {
      if (job && job.applying !== current.applying) card.show(!job.applying);
    } else {
      card?.host.remove();
      card = job ? mount(job) : null;
    }
    // Greenhouse redraws its whole page while loading, which drops anything added to it.
    if (card && !card.host.isConnected) document.documentElement.append(card.host);
    current = job;
  }
  sync();
  setInterval(sync, 700);
})();
