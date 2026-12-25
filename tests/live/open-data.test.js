// Tests for openData in docs/shared.js: the site's own copy first, then the backup address,
// and a missing file is never mixed up with a failed download. Run: node --test "tests/live/*.test.js"
const test = require('node:test');
const assert = require('node:assert/strict');
const { openData } = require('../../docs/shared.js');

const RAW = 'https://raw.githubusercontent.com/';
const answers = (map) => { const asked = []; const get = async (u) => { asked.push(u); const s = map[u]; if (!s) throw new Error('offline'); return { ok: s === 200, status: s }; }; return { asked, get }; };

test('the site has the file: one download, nothing from GitHub', async () => {
  const a = answers({ 'data/hero/lion.json': 200 });
  assert.equal((await openData('data/hero/lion.json', a.get)).ok, true);
  assert.deepEqual(a.asked, ['data/hero/lion.json']);
});
test('the site cannot give it: the backup address is used', async () => {
  const hero = RAW + 'itemancer/itemancer.github.io/data/out/hero/lion.json', items = RAW + 'odota/dotaconstants/master/build/items.json';
  for (const status of [404, 429, 503, 0]) assert.equal((await openData('data/hero/lion.json', answers({ 'data/hero/lion.json': status, [hero]: 200 }).get)).ok, true);
  assert.equal((await openData('data/const/items.json', answers({ [items]: 200 }).get)).ok, true);
});
test('a file that does not exist is null; a failed download is an error', async () => {
  const hero = RAW + 'itemancer/itemancer.github.io/data/out/hero/new.json';
  assert.equal(await openData('data/hero/new.json', answers({ 'data/hero/new.json': 404, [hero]: 404 }).get), null);
  await assert.rejects(openData('data/hero/new.json', answers({ 'data/hero/new.json': 404, [hero]: 429 }).get), /error 429/);
  await assert.rejects(openData('data/hero/new.json', answers({}).get), /no connection/);
});
