'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { fitCounters, fitCareful, fitReasons, FIT_ANSWERS } = require('../../docs/matchups.js');

const PA = { hero: 'Phantom Assassin', pos: 1, fit: { f: [['evasion', 'Blur', null], ['attacks', null, null]], u: {}, l: { monkey_king_bar: 1.2, ghost: [1, 0.1] } } };
const DOOM = { hero: 'Doom', pos: 3, fit: { f: [['targeted', 'Doom', null], ['purge', 'Doom', null], ['mute', 'Doom', 'level 25'], ['break', 'Doom', 'Scepter']], u: {}, l: { sphere: 0.8, ghost: -0.3, manta: -0.2 } } };
const CARRY = { monkey_king_bar: 0.18, sphere: 0.1, ghost: 0.001 }, SUPPORT = { ghost: 0.12, glimmer_cape: 0.4 };
const me = (pos) => ({ pos, fit: { f: [['buff', 'Windrun', null], ['evasion', 'Windrun', null]], u: { 1: CARRY, 5: SUPPORT }, l: {} } });

test('counters fit your position: a carry gets Monkey King Bar, a support Ghost Scepter', () => {
  const items = (p) => fitCounters(me(p), [PA, DOOM]).map((x) => x.item);
  assert.deepStrictEqual(items(1), ['monkey_king_bar', 'sphere']);
  assert.deepStrictEqual(items(5), ['ghost']);
});

test('the reason names the exact ability, and the share goes up against the hero', () => {
  const top = fitCounters(me(1), [PA])[0];
  assert.strictEqual(top.why[0].text, 'Hits through Blur');
  assert.ok(top.share > top.usual && top.usual === 0.18);
});

test('attacks only count when the enemy is a core', () => {
  assert.strictEqual(fitCounters(me(5), [{ ...PA, pos: 4 }]).length, 0);
});

test('an item the enemy removes gets a warning', () => {
  const ghost = fitCounters(me(5), [PA, DOOM]).find((x) => x.item === 'ghost');
  assert.strictEqual(ghost.bad[0].text, 'Doom removes it');
});

test('what needs a talent or Scepter comes after what works at once, and keeps its note', () => {
  const e = { hero: 'X', pos: 2, fit: { f: [['targeted', 'Late', 'Scepter'], ['targeted', 'Now', null]] } };
  assert.deepStrictEqual(fitReasons(FIT_ANSWERS, 'sphere', e).map((r) => [r.text, r.needs]), [['Blocks Now', null], ['Blocks Late', 'Scepter']]);
});

test('be careful: your spoiled item, their item against your ability, and one line for Doom', () => {
  assert.deepStrictEqual(fitCareful(me(5), [PA, DOOM], ['ghost', 'manta'], ['nullifier', 'blink']).map((c) => [c.item, c.text, c.needs]),
    [['ghost', 'Doom removes it', null], ['nullifier', 'removes your Windrun', null], [null, 'Doom blocks your items', 'level 25']]);
});

test('no numbers for a hero: nothing is made up', () => {
  assert.deepStrictEqual(fitCounters({ pos: 1, fit: null }, [PA]), []);
  assert.deepStrictEqual(fitCounters(me(1), [{ hero: 'New', pos: 1, fit: undefined }]), []);
});
