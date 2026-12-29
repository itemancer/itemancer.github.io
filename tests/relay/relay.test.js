// Relay tests with an in-memory stand-in for Durable Object storage.
// Run: node --test "tests/relay/*.test.js"
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

class FakeStorage {
  constructor() { this.m = new Map(); this.alarm = null; }
  async get(k) { return this.m.get(k); }
  async put(k, v) { if (typeof k === 'object') for (const [a, b] of Object.entries(k)) this.m.set(a, b); else this.m.set(k, v); }
  async setAlarm(t) { this.alarm = t; }
  async getAlarm() { return this.alarm; }
  async deleteAll() { this.m.clear(); }
}
async function load() {
  const mod = await import(path.join(__dirname, '..', '..', 'relay', 'src', 'index.js'));
  const objects = new Map();
  const env = { PAIRS: {
    idFromName: (n) => n,
    get: (id) => { if (!objects.has(id)) objects.set(id, new mod.Pair({ storage: new FakeStorage() })); const o = objects.get(id); return { fetch: (u, init) => o.fetch(new Request(u, init)) }; },
  } };
  const call = (method, p, { body, key, origin } = {}) => mod.default.fetch(new Request('https://relay.test' + p, {
    method, body, headers: { ...(key ? { Authorization: 'Bearer ' + key } : {}), ...(origin ? { Origin: origin } : {}) },
  }), env);
  return { mod, objects, call };
}

test('pair, write with the key, read by code', async () => {
  const { call } = await load();
  const r = await call('POST', '/pair');
  assert.equal(r.status, 201);
  const { code, key } = await r.json();
  assert.match(code, /^[A-Z2-9]{8}$/);
  assert.equal(key.length, 64);
  assert.equal((await call('PUT', '/state/' + code, { key, body: JSON.stringify({ hero: 'Lion' }) })).status, 200);
  const got = await (await call('GET', '/state/' + code)).json();
  assert.deepEqual(got.state, { hero: 'Lion' });
  assert.equal(got.v, 1);
});

test('a wrong key cannot write', async () => {
  const { call } = await load();
  const { code } = await (await call('POST', '/pair')).json();
  assert.equal((await call('PUT', '/state/' + code, { key: 'nope', body: '{"hero":"Pudge"}' })).status, 403);
  assert.equal((await (await call('GET', '/state/' + code)).json()).state, null);
});

test('unknown code is 404; bad codes and bodies are refused', async () => {
  const { call } = await load();
  assert.equal((await call('GET', '/state/ABCDEFGH')).status, 404);
  assert.equal((await call('GET', '/state/abc')).status, 404);
  const { code, key } = await (await call('POST', '/pair')).json();
  assert.equal((await call('PUT', '/state/' + code, { key, body: 'not json' })).status, 400);
  assert.equal((await call('PUT', '/state/' + code, { key, body: JSON.stringify({ x: 'y'.repeat(20000) }) })).status, 413);
});

test('expiry: state erased after 6 h, pairing deleted after 30 idle days', async () => {
  const { call, objects } = await load();
  const { code, key } = await (await call('POST', '/pair')).json();
  await call('PUT', '/state/' + code, { key, body: '{"hero":"Lion"}' });
  const o = objects.get(code);
  await o.alarm();                                                  // the 6-hour alarm
  const after6h = await (await call('GET', '/state/' + code)).json();
  assert.equal(after6h.state, null);                               // game state gone
  assert.equal((await call('PUT', '/state/' + code, { key, body: '{}' })).status, 200);   // still paired
  o.rec = { ...o.rec, t: Date.now() - 31 * 24 * 3600 * 1000 };   // last update 31 days ago
  await o.alarm();                                                  // 30 days idle
  assert.equal((await call('GET', '/state/' + code)).status, 404);
});

test('writes: unchanged updates are kept in memory; real changes and once a minute are saved', async () => {
  const { call, objects } = await load();
  const { code, key } = await (await call('POST', '/pair')).json();
  const o = objects.get(code);
  let puts = 0; const put = o.ctx.storage.put.bind(o.ctx.storage); o.ctx.storage.put = async (...a) => { puts++; return put(...a); };
  const send = (clock, items) => call('PUT', '/state/' + code, { key, body: JSON.stringify({ phase: 'playing', clock, gold: clock, items }) });
  await send(60, ['blink']);                      // first real state: saved
  await send(75, ['blink']); await send(90, ['blink']);   // only the clock moved: memory only
  assert.equal(puts, 1);
  const now = await (await call('GET', '/state/' + code)).json();
  assert.equal(now.state.clock, 90);               // readers still get the latest
  await send(105, ['blink', 'bkb']);              // an item: saved
  assert.equal(puts, 2);
  o.savedAt -= 61 * 1000;                          // a minute later the clock is saved too
  await send(120, ['blink', 'bkb']);
  assert.equal(puts, 3);
  const fresh = new (o.constructor)({ storage: o.ctx.storage });   // object restarted: reads what was saved
  assert.equal((await fresh.fetch(new Request('https://do/state'))).status, 200);
});

test('CORS: only the site may read from a browser', async () => {
  const { call } = await load();
  const { code } = await (await call('POST', '/pair')).json();
  const ok = await call('GET', '/state/' + code, { origin: 'https://itemancer.github.io' });
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://itemancer.github.io');
  const other = await call('GET', '/state/' + code, { origin: 'https://evil.example' });
  assert.equal(other.headers.get('Access-Control-Allow-Origin'), null);
});

test('timer starts the right workflow with the token, and says what is missing', async () => {
  const { mod } = await load();
  const sent = [];
  const fake = async (url, init) => { sent.push({ url, init }); return { status: 204 }; };
  assert.equal(await mod.startWorkflow('47 */2 * * *', { GH_DISPATCH_TOKEN: 't0k' }, fake), 'started collect.yml');
  assert.equal(await mod.startWorkflow('17 */6 * * *', { GH_DISPATCH_TOKEN: 't0k' }, fake), 'started extract.yml');
  assert.equal(await mod.startWorkflow('30 4 * * *', { GH_DISPATCH_TOKEN: 't0k' }, fake), 'started nightly.yml');
  assert.match(sent[0].url, /\/actions\/workflows\/collect\.yml\/dispatches$/);
  assert.equal(sent[0].init.headers.Authorization, 'Bearer t0k');
  assert.deepEqual(JSON.parse(sent[0].init.body), { ref: 'main' });
  assert.equal(await mod.startWorkflow('47 */2 * * *', {}, fake), 'GH_DISPATCH_TOKEN is not set');
  assert.equal(await mod.startWorkflow('1 2 3 4 5', { GH_DISPATCH_TOKEN: 't' }, fake), 'unknown cron 1 2 3 4 5');
  assert.equal(sent.length, 3);
  // wrangler.toml lists the same crons
  const toml = require('node:fs').readFileSync(path.join(__dirname, '..', '..', 'relay', 'wrangler.toml'), 'utf8');
  for (const c of Object.keys(mod.CRON_WORKFLOWS)) assert.ok(toml.includes(`"${c}"`), c);
});

test('GSI straight from Dota: trimmed like the helper, bought times kept, parse asked once', async () => {
  const { call, objects } = await load();
  const { code, key } = await (await call('POST', '/pair')).json();
  const gsi = (clock, state, items, token = key, heroExtra = {}) => call('POST', '/gsi/' + code, { body: JSON.stringify({
    auth: { token }, provider: { name: 'Dota 2' },
    map: { matchid: '7777', clock_time: clock, game_state: state },
    player: { team_name: 'radiant', kills: 1, deaths: 0, assists: 2, last_hits: 30, denies: 4, gold: 600, gpm: 400, xpm: 450, steamid: '7656119', name: 'Someone' },
    hero: { name: 'npc_dota_hero_lion', level: 6, talent_1: true, ...heroExtra },
    abilities: { ability0: { name: 'lion_impale', level: 2 }, ability1: { name: 'special_bonus_unique_lion', level: 0 } },
    items: { slot0: { name: 'item_magic_wand' }, slot1: { name: items }, slot6: { name: 'item_branches' }, neutral0: { name: 'item_imp_claw' }, neutral1: { name: 'item_enhancement_brawny' } },
  }) });
  assert.equal((await gsi(300, 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS', 'empty', 'wrong')).status, 403);
  assert.equal((await gsi(300, 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS', 'empty')).status, 200);
  assert.equal((await gsi(600, 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS', 'item_blink')).status, 200);
  // Aghanim's Shard is used up on purchase: it shows only as hero.aghanims_shard
  assert.equal((await gsi(700, 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS', 'item_blink', key, { aghanims_shard: true })).status, 200);
  const { state } = await (await call('GET', '/state/' + code)).json();
  assert.equal(state.hero, 'npc_dota_hero_lion');
  assert.deepEqual(state.items, ['magic_wand', 'blink', '', '', '', '']);
  assert.deepEqual(state.backpack, ['branches', '', '']);
  assert.deepEqual([state.neutral, state.enchant], ['imp_claw', 'enhancement_brawny']);
  assert.deepEqual(state.bought, { magic_wand: 300, branches: 300, blink: 600, aghanims_shard: 700 });
  assert.deepEqual(state.abilities, { lion_impale: 2 });
  assert.deepEqual(state.kda, [1, 0, 2]);
  assert.deepEqual(state.talents, [1]);
  assert.ok(!JSON.stringify(state).includes('7656119') && !JSON.stringify(state).includes('Someone'), 'no Steam id or name stored');
  // Game over: the Durable Object says to request a parse, once
  const obj = [...objects.values()][0];
  const end = async () => (await obj.fetch(new Request('https://do/gsi', { method: 'POST', body: JSON.stringify({ keyHash: await sha(key), payload: { map: { matchid: '7777', game_state: 'DOTA_GAMERULES_STATE_POST_GAME', clock_time: 1900 } } }) }))).json();
  assert.equal((await end()).parse, '7777');
  assert.equal((await end()).parse, null);
});

test('two bot games in a row: no match number, items of the first are not carried into the second', async () => {
  const { call } = await load();
  const { code, key } = await (await call('POST', '/pair')).json();
  const gsi = (clock, item) => call('POST', '/gsi/' + code, { body: JSON.stringify({ auth: { token: key }, map: { matchid: '0', clock_time: clock, game_state: 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS' },
    player: {}, hero: { name: 'npc_dota_hero_axe', level: 1 }, items: { slot0: { name: item } } }) });
  const bought = async () => (await (await call('GET', '/state/' + code)).json()).state.bought;
  await gsi(900, 'item_blink'); await gsi(960, 'item_blade_mail');
  assert.deepEqual(await bought(), { blink: 900, blade_mail: 960 });
  await gsi(5, 'item_tango');
  assert.deepEqual(await bought(), { tango: 5 });
});

test('GSI config version: /gsi/<code>/<n> is stored as cfgv, old files (no n) count as 1', async () => {
  const { call } = await load();
  const { code, key } = await (await call('POST', '/pair')).json();
  const body = JSON.stringify({ auth: { token: key }, map: { game_state: 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS', clock_time: 60 }, hero: { name: 'npc_dota_hero_lion' } });
  assert.equal((await call('POST', '/gsi/' + code, { body })).status, 200);
  let { state } = await (await call('GET', '/state/' + code)).json();
  assert.deepEqual([state.src, state.cfgv], ['cfg', 1]);
  assert.equal((await call('POST', '/gsi/' + code + '/2', { body })).status, 200);
  ({ state } = await (await call('GET', '/state/' + code)).json());
  assert.equal(state.cfgv, 2);
  assert.equal((await call('POST', '/gsi/' + code + '/x', { body })).status, 404);
});

async function sha(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

test('after Cloudflare clears its memory, the once-a-minute save still comes due', async () => {
  const { mod, call, objects } = await load();
  const { code, key } = await (await call('POST', '/pair')).json();
  await call('PUT', '/state/' + code, { key, body: '{"hero":"Lion","clock":10}' });
  const storage = objects.get(code).ctx.storage;
  storage.m.set('rec', { ...storage.m.get('rec'), t: Date.now() - 61 * 1000 });   // saved 61 s ago
  objects.set(code, new mod.Pair({ storage }));                                    // memory gone
  let alarms = 0; const set = storage.setAlarm.bind(storage); storage.setAlarm = (t) => { alarms++; return set(t); };
  await call('PUT', '/state/' + code, { key, body: '{"hero":"Lion","clock":71}' });
  assert.equal(JSON.parse(storage.m.get('rec').state).clock, 71);
  assert.equal(alarms, 0);   // the 6-hour alarm is not set again on every wake-up
});

test('daily limit: nothing is said until under 20% is left, then the hours left and the reset time', async () => {
  const { lowNote, dayOf } = await import(path.join(__dirname, '..', '..', 'relay', 'src', 'meter.js'));
  const now = Date.UTC(2026, 11, 25, 15, 0), day = dayOf(now);
  assert.equal(lowNote({ day, used: 80000 }, now), null);
  assert.deepEqual(lowNote({ day, used: 80800 }, now), { hours: 40, reset: Date.UTC(2026, 11, 26) });
  assert.equal(lowNote({ day, used: 120000 }, now).hours, 0);
  assert.equal(lowNote({ day: day - 1, used: 99000 }, now), null);   // yesterday's count
});

test('daily limit: 1 in 50 requests adds 50 to the counter, and the count starts again each day', async () => {
  const m = await import(path.join(__dirname, '..', '..', 'relay', 'src', 'meter.js'));
  const meter = new m.Meter({ storage: new FakeStorage() }), jobs = [];
  const env = { METER: { idFromName: (n) => n, get: () => ({ fetch: (u) => meter.fetch(new Request(u)) }) } }, ctx = { waitUntil: (p) => jobs.push(p) };
  const now = Date.now(); m.seen.askedAt = now;
  for (let i = 0; i < 100; i++) { m.count(env, ctx, now, i / 100); await Promise.all(jobs); }   // 0.00 and 0.01 are under 1/50
  assert.equal(jobs.length, 2);
  assert.equal(m.seen.known.used, 100);
  await meter.ctx.storage.put('used', { day: m.dayOf(now) - 1, used: 90000 });
  assert.equal((await (await meter.fetch(new Request('https://do/?add=50'))).json()).used, 50);
  m.seen.known = null; m.seen.askedAt = 0;
});

test('daily limit: a low count reaches the page, and a used-up limit is a clear answer', async () => {
  const { mod, call } = await load();
  const m = await import(path.join(__dirname, '..', '..', 'relay', 'src', 'meter.js'));
  const { code } = await (await call('POST', '/pair')).json();
  assert.equal((await (await call('GET', '/state/' + code)).json()).low, undefined);
  m.seen.known = { day: m.dayOf(Date.now()), used: 90400 };
  assert.equal((await (await call('GET', '/state/' + code)).json()).low.hours, 20);
  m.seen.known = null;
  const env = (msg) => ({ PAIRS: { idFromName: (n) => n, get: () => ({ fetch: async () => { throw new Error(msg); } }) } });
  const ask = (msg) => mod.default.fetch(new Request('https://relay.test/state/ABCDEFGH', { headers: { Origin: 'https://itemancer.github.io' } }), env(msg));
  const full = await ask('Exceeded allowed volume of requests in Durable Objects free tier.');
  assert.equal(full.status, 429);
  assert.equal(full.headers.get('Access-Control-Allow-Origin'), 'https://itemancer.github.io');
  const b = await full.json(); assert.ok(b.full && b.reset > Date.now());
  assert.equal((await ask('internal error')).status, 503);
});
