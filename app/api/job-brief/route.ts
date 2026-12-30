import { NextRequest, NextResponse } from "next/server";
import { getBoard } from "@/lib/data";
import { clientIp, eventLimited, limited, PER_IP, upstreamLimited } from "@/lib/limit";
import { readCapped } from "@/lib/mcp-http";
import { logWeb, type Usage } from "@/lib/log";
import { parseAtsId } from "@/lib/ats";
import { lookupJobBrief, writeJobBrief } from "@/lib/network";
import { recordEvent } from "@/lib/store";

export const runtime = "nodejs";
export const maxDuration = 60;

// The Chrome extension (extension/) calls this from the job page itself, so those sites are the only
// other origins allowed to read the answer. No cookies are involved.
const EXTENSION_ORIGINS = new Set(["https://job-boards.greenhouse.io", "https://boards.greenhouse.io", "https://job-boards.eu.greenhouse.io", "https://boards.eu.greenhouse.io", "https://jobs.ashbyhq.com"]);
function cors(req: NextRequest): Record<string, string> {
  const origin = req.headers.get("origin");
  if (!origin || !EXTENSION_ORIGINS.has(origin)) return {};
  return { "access-control-allow-origin": origin, "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type, x-one-link-source", "access-control-max-age": "86400", vary: "origin" };
}

export function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: cors(req) });
}

export async function POST(req: NextRequest) {
  const started = performance.now();
  const fail = (error: string, status: number, code: string, usage?: Usage) => {
    logWeb("/api/job-brief", started, status, code, usage);
    return NextResponse.json({ error, code }, { status, headers: cors(req) });
  };
  const ok = async (brief: unknown, usage?: Usage) => {
    logWeb("/api/job-brief", started, 200, undefined, usage);
    if (req.headers.get("x-one-link-source") === "extension" && !(await eventLimited(clientIp(req.headers)))) await recordEvent("extension_brief", "extension").catch(() => {});
    return NextResponse.json({ brief }, { headers: cors(req) });
  };
  // Read at most 4 KB whatever Content-Length says, so a chunked body can't be buffered whole.
  const raw = await readCapped(req.body, 4 * 1024);
  if (raw.length > 4 * 1024) return fail("Bad request.", 413, "payload_too_large");
  const body = (() => {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  })();
  const id = typeof body?.id === "string" ? body.id.trim().toLowerCase() : "";
  if (await upstreamLimited(clientIp(req.headers))) return fail("Too many requests. Try again in a few minutes.", 429, "rate_limited");
  const found = await lookupJobBrief(id, await getBoard());
  if (found.kind === "invalid" || found.kind === "missing") return fail(parseAtsId(id) ? "We couldn't read that job post. It may have closed." : "That role isn't on the talent network.", 404, "not_found");
  if (found.kind === "board" || found.kind === "saved") return ok(found.brief);
  if (found.kind === "pending") {
    // Someone else's request is writing this brief right now: wait for it instead of paying twice.
    const joined = await writeJobBrief(found.job);
    return "error" in joined ? fail(joined.error, joined.status, joined.category) : ok(joined.brief);
  }
  // Only a new brief costs a model call, so only it counts toward the hourly limit.
  if (!process.env.ANTHROPIC_API_KEY) return fail("Live briefs are switched off right now.", 503, "model_unavailable");
  if (await limited(clientIp(req.headers))) return fail(`You've used your ${PER_IP} new briefs for this hour. Try again later.`, 429, "rate_limited");
  const result = await writeJobBrief(found.job);
  if ("error" in result) return fail(result.error, result.status, result.category, result.usage);
  return ok(result.brief, result.usage);
}
