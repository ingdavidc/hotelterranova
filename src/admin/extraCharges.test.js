import test from 'node:test';
import assert from 'node:assert/strict';
import { applyExtraCharges, parseCopAmount } from './extraCharges.js';

const baseState = () => ({
  rooms: [
    { id: 102, status: 'ocupada', extras: [] },
    { id: 101, status: 'disponible' },
  ],
  inventoryItems: [
    { id: 1, name: 'Agua', price: 3000, stock: 5, type: 'product' },
    { id: 2, name: 'Gaseosa', price: 4000, stock: 2, type: 'product' },
    { id: 3, name: 'Lavandería', price: 15000, stock: null, type: 'service' },
  ],
  salesHistory: [],
});

const NOW = 1700000000000;
const line = (itemId, amount, isPaid = false, desc = 'x') => ({ itemId, desc, amount, isPaid });

test('múltiples productos en una sola operación', () => {
  const s = baseState();
  const r = applyExtraCharges(s, 102, [line(1, 3000, true), line(2, 4000, false)], { now: NOW });
  assert.equal(r.ok, true);
  assert.equal(r.state.rooms[0].extras.length, 2);
  assert.deepEqual(r.state.inventoryItems.map((i) => i.stock), [4, 1, null]);
  assert.equal(r.state.salesHistory.length, 1);
  assert.equal(r.state.salesHistory[0].amount, 3000);
  assert.equal(new Set(r.state.rooms[0].extras.map((e) => e.id)).size, 2);
});

test('SKU repetido agrega el conteo y falla sin mutar si excede stock', () => {
  const s = baseState();
  const copy = structuredClone(s);
  const ok = applyExtraCharges(s, 102, [line(2, 4000), line(2, 4000)], { now: NOW });
  assert.equal(ok.ok, true);
  assert.equal(ok.state.inventoryItems[1].stock, 0);
  const bad = applyExtraCharges(s, 102, [line(1, 3000), line(2, 4000), line(2, 4000), line(2, 4000)], { now: NOW });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Stock insuficiente/);
  assert.deepEqual(s, copy);
});

test('servicio no consume stock y manual se admite', () => {
  const r = applyExtraCharges(baseState(), 102, [line(3, 15000, true), line(null, '$12.500', true, 'Minibar')], { now: NOW });
  assert.equal(r.ok, true);
  assert.deepEqual(r.state.inventoryItems.map((i) => i.stock), [5, 2, null]);
  assert.deepEqual(r.state.rooms[0].extras.map((e) => e.amount), [15000, 12500]);
  assert.equal(r.state.salesHistory.length, 2);
});

test('stock o habitación desactualizados fallan sin mutar', () => {
  const s = baseState();
  s.inventoryItems[0].stock = 0;
  const copy = structuredClone(s);
  assert.equal(applyExtraCharges(s, 102, [line(1, 3000)], { now: NOW }).ok, false);
  assert.equal(applyExtraCharges(s, 101, [line(null, 1000, false, 'a')], { now: NOW }).ok, false);
  assert.equal(applyExtraCharges(s, 999, [line(null, 1000, false, 'a')], { now: NOW }).ok, false);
  assert.equal(applyExtraCharges(s, 102, [line(2, 3999)], { now: NOW }).ok, false); // precio cambiado
  assert.equal(applyExtraCharges(s, 102, [line(77, 1000)], { now: NOW }).ok, false); // ítem retirado
  assert.deepEqual(s, copy);
  s.inventoryItems[0].stock = null;
  assert.equal(applyExtraCharges(s, 102, [line(1, 3000)], { now: NOW }).ok, false);
});

test('carrito vacío, descripción e importes inválidos', () => {
  const s = baseState();
  assert.equal(applyExtraCharges(s, 102, [], { now: NOW }).ok, false);
  assert.equal(applyExtraCharges(s, 102, [line(null, 1000, false, '  ')], { now: NOW }).ok, false);
  for (const bad of ['3,5', '1.5', '0', '-100', '1.000,000', 'abc', '', 12.5]) {
    assert.equal(parseCopAmount(bad), null, String(bad));
  }
  assert.equal(parseCopAmount('3.000'), 3000);
  assert.equal(parseCopAmount('3,000'), 3000);
  assert.equal(parseCopAmount(3000), 3000);
});

test('IDs únicos ante reintento en el mismo instante', () => {
  const first = applyExtraCharges(baseState(), 102, [line(null, 1000, true, 'a'), line(null, 2000, true, 'b')], { now: NOW });
  const second = applyExtraCharges(first.state, 102, [line(null, 1000, true, 'a')], { now: NOW });
  const ids = second.state.rooms[0].extras.map((e) => e.id);
  assert.equal(new Set(ids).size, 3);
  const sids = second.state.salesHistory.map((x) => x.id);
  assert.equal(new Set(sids).size, 3);
});
