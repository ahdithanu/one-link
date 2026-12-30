import { randomUUID } from "node:crypto";
import { del, list, put } from "@vercel/blob";
import { getRedis, reserveDaily } from "./limit";

// One daily budget for every brief a visitor or an agent can cause: pasted jobs, network roles and
// the extension. Each reserves a slot before its model call, so the day's spend has a ceiling.
const today = () => new Date().toISOString().slice(0, 10);

export function dailyCap() {
  const n = Number(process.env.DAILY_BRIEF_CAP);
  return Number.isInteger(n) && n >= 0 ? n : 100;
}

// Without Redis: one marker blob per brief. Counting then writing isn't atomic, so two instances
// racing at the limit can go a little over. Redis removes that race.
async function reserveWithBlobs(cap: number) {
  let count = 0;
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: `spend/${today()}/`, limit: 1000, cursor });
    count += page.blobs.length;
    cursor = page.cursor;
  } while (cursor);
  if (count >= cap) return null;
  const marker = await put(`spend/${today()}/${randomUUID()}`, "1", { access: "private", addRandomSuffix: false, contentType: "text/plain" });
  return async () => {
    await del(marker.url);
  };
}

// Returns a function that gives the slot back, or null when the day's budget is used up. Throws when
// the budget can't be checked, and callers then refuse, because the next step spends money.
export async function reserveBrief(): Promise<(() => Promise<void>) | null> {
  const cap = dailyCap();
  const redis = getRedis();
  if (redis) {
    // Atomic across instances. If Redis fails, fall back to the blob count.
    try {
      return await reserveDaily(redis, cap);
    } catch {}
  }
  return reserveWithBlobs(cap);
}
