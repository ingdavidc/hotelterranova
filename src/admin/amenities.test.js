import test from 'node:test';
import assert from 'node:assert/strict';
import { companionsTotal, extraLinesText, offeredExtras, quoteExtras } from './amenities.js';

const prices = { breakfast: 12000, air_conditioning: 20000, companion: 15000 };

test('cada acompañante se cobra por noche sin elegirlo', () => {
  assert.deepEqual(quoteExtras(prices, [], 3, 2), { extras: [], expectedExtraPrices: { companion: 15000 }, expectedExtrasTotal: 60000 });
  assert.deepEqual(quoteExtras(prices, ['breakfast'], 2, 2),
    { extras: ['breakfast'], expectedExtraPrices: { companion: 15000, breakfast: 12000 }, expectedExtrasTotal: 78000 });
  assert.equal(extraLinesText([{ kind: 'companion' }, { kind: 'breakfast' }]), 'Acompañante, Desayuno');
});

test('una persona, o un hotel sin ese precio, no suma acompañantes', () => {
  assert.deepEqual(quoteExtras(prices, [], '1', 2), { extras: [], expectedExtraPrices: {}, expectedExtrasTotal: 0 });
  assert.equal(companionsTotal({}, 4, 2), 0);
  assert.equal(companionsTotal(prices, 0, 2), 0);
  assert.equal(companionsTotal(prices, 2, 0), 0);
});

test('ofrece aire y jacuzzi solo donde están instalados', () => {
  assert.deepEqual(offeredExtras({ amenities: ['fan'], extraPrices: prices }), { breakfast: 12000, companion: 15000 });
});
