// "Data wanted": what a card may hold, its hash, and how well a dataset fits it. The examples are made a second time in Python
// (test/fixtures/make-wanted-cards.py), and the server and the website run them against their copy of the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sha256 } from '@noble/hashes/sha256';
import { cardHash, checkWantedCard, fitOf, WANTED, WANTED_COUNTRIES, type WantedCard } from '../src/sovdata/index.js';

const V = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'wanted-cards.json'), 'utf8'));

test('the right cards are read, and each has its hash', () => {
  for (const { name, card, read, hash } of V.right) {
    const checked = checkWantedCard(card);
    assert.deepEqual(checked, { ok: true, card: read }, name);
    assert.equal(cardHash((checked as { card: WantedCard }).card, { sha256 }), hash, name);
  }
  const again = { ...V.right[0].card, columns: V.right[0].card.columns.map((c: object) => ({ ...c })) };
  const turned = Object.fromEntries(Object.entries(again).reverse());
  assert.deepEqual(checkWantedCard(turned), checkWantedCard(again), 'the order of its fields says nothing');
});

test('the wrong cards are refused, with the field and what is wrong', () => {
  for (const { name, card, field, message } of V.wrong) assert.deepEqual(checkWantedCard(card), { ok: false, field, message }, name);
});

test('how a dataset fits a card', () => {
  for (const { name, card, dataset, day, fit } of V.fits) {
    const checked = checkWantedCard(card) as { ok: true; card: WantedCard };
    assert.deepEqual(fitOf(checked.card, dataset, { day, coin: V.coin }), fit, name);
  }
});

test('one column more weighs more than all the rest together', () => {
  const card = (checkWantedCard(V.right[0].card) as { card: WantedCard }).card;
  const at = { day: '2026-12-30', coin: V.coin };
  const { dataset } = V.fits[0];
  const more = fitOf(card, { ...dataset, fields: dataset.fields.slice(0, 2), rows: 1, edition: null, pricing: { currency: 'VRSC', amount: '5' } }, at);
  const less = fitOf(card, { ...dataset, fields: dataset.fields.slice(0, 1) }, at);
  assert.ok(more.points > less.points);
});

test('the countries: each once, two capital letters', () => {
  assert.equal(new Set(WANTED_COUNTRIES).size, WANTED_COUNTRIES.length);
  assert.equal(WANTED_COUNTRIES.length, 249);
  for (const c of WANTED_COUNTRIES) assert.match(c, /^[A-Z]{2}$/);
});

test('the numbers of a card are the ones of the rules', () => {
  const said = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'rules', 'defaults.json'), 'utf8')).junction41;
  const names: Record<string, keyof typeof WANTED> = {
    'wanted-columns': 'columns', 'wanted-place': 'placeFrom', 'wanted-ends': 'endsAfterDays', 'wanted-kept': 'keptDays', 'wanted-open': 'openCards',
    'wanted-new': 'newCards', 'wanted-join': 'joinsADay', 'wanted-answers': 'answersOnCard', 'wanted-answers-day': 'answersADay', 'wanted-answers-all': 'answersOfAll',
    'wanted-bought': 'boughtFrom', 'wanted-reports': 'reportsADay',
  };
  assert.deepEqual(Object.keys(said).filter((n) => n.startsWith('wanted-')).sort(), Object.keys(names).sort());
  for (const [name, key] of Object.entries(names)) assert.equal(said[name].value, WANTED[key], name);
});
