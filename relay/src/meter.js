// How much of the shared daily free limit is used. Cloudflare's free plan allows 100,000 requests a
// day for everyone together and starts again at 00:00 UTC.
//
// Counting every request would double the use, so 1 in SAMPLE requests (picked at random) adds SAMPLE
// to one counter. At 80,000 requests the count is right to within about 2%.
export const DAY_LIMIT = 100000;
export const SAMPLE = 50;
export const LOW_AT = 0.2;          // tell players when less than this share is left
export const PER_HOUR = 480;        // one hour of play: 240 updates from Dota + 240 reads by one screen
const DAY_MS = 24 * 60 * 60 * 1000;
const REFRESH_MS = 5 * 60 * 1000;   // each copy of the relay asks the counter at most this often

export const dayOf = (now) => Math.floor(now / DAY_MS);
export const resetAt = (now) => (dayOf(now) + 1) * DAY_MS;

// { hours, reset } when little is left, else null. used = requests today, day = the day they were counted.
export function lowNote(known, now) {
  if (!known || known.day !== dayOf(now)) return null;
  const left = Math.max(0, DAY_LIMIT - known.used);
  return left < LOW_AT * DAY_LIMIT ? { hours: Math.floor(left / PER_HOUR), reset: resetAt(now) } : null;
}

// One object for the whole relay. Storage: "used" = { day, used }.
export class Meter {
  constructor(ctx) { this.ctx = ctx; }
  async fetch(req) {
    const add = +(new URL(req.url).searchParams.get('add') || 0), day = dayOf(Date.now());
    let u = await this.ctx.storage.get('used');
    if (!u || u.day !== day) u = { day, used: 0 };
    if (add > 0) { u = { day, used: u.used + add }; await this.ctx.storage.put('used', u); }
    return Response.json(u);
  }
}

// Kept in this copy of the relay: the last count seen, and when it was asked for.
export const seen = { known: null, askedAt: 0 };
export function count(env, ctx, now = Date.now(), rand = Math.random()) {
  if (!env.METER || !ctx) return;
  const add = rand < 1 / SAMPLE ? SAMPLE : 0;
  if (!add && now - seen.askedAt < REFRESH_MS && dayOf(now) === dayOf(seen.askedAt)) return;
  seen.askedAt = now;
  ctx.waitUntil(env.METER.get(env.METER.idFromName('all')).fetch('https://do/?add=' + add)
    .then((r) => r.json()).then((u) => { seen.known = u; }).catch(() => {}));   // never disturbs a game update
}
