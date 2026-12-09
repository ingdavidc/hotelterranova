import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCheckIn, applyCheckOut, summarizeDay, hotelDate, pendingTotal, accommodationPaid,
} from './cash.js';

const NOW = Date.parse('2026-03-10T15:00:00Z');
const baseState = () => ({
  rooms: [
    { id: 101, status: 'disponible', cleanStatus: 'limpia' },
    { id: 102, status: 'disponible', cleanStatus: 'sucia' },
    { id: 202, status: 'ocupada', cleanStatus: 'limpia', guest: 'Seed' },
  ],
  inventoryItems: [],
  salesHistory: [],
});
const input = (o = {}) => ({
  roomId: 101, guestName: 'Ana', checkoutDate: '2026-03-12', amount: '150.000', paymentMethod: 'Efectivo', ...o,
});
const occupied = (extras) => {
  const r = applyCheckIn(baseState(), input(), { now: NOW });
  r.state.rooms[0].extras = extras;
  return r.state;
};
const snap = (room) => ({ checkinDate: room.checkinDate ?? null, pendingTotal: pendingTotal(room), pendingCount: (room.extras || []).filter(e => !e.isPaid).length });

test('check-in ocupa y registra hospedaje en una transición', () => {
  const r = applyCheckIn(baseState(), input({ paymentMethod: 'Nequi', transactionCode: ' R1 ' }), { now: NOW, wifiPin: '123456' });
  assert.equal(r.ok, true);
  assert.equal(r.state.rooms[0].status, 'ocupada');
  assert.equal(r.state.rooms[0].amountPaid, 150000);
  assert.deepEqual(r.state.salesHistory.map(s => [s.type, s.amount, s.method, s.reference, s.date]),
    [['hospedaje', 150000, 'Nequi', 'R1', new Date(NOW).toISOString()]]);
});

test('check-in rechaza sin mutar: sucia, ocupada, monto, referencia, método', () => {
  const state = baseState();
  const before = JSON.stringify(state);
  for (const bad of [
    input({ roomId: 102 }), input({ roomId: 202 }), input({ roomId: 999 }),
    input({ amount: '0' }), input({ amount: '1,5' }), input({ guestName: '  ' }),
    input({ checkoutDate: '2026-03-09' }), input({ checkoutDate: '2026-02-31' }),
    input({ paymentMethod: 'PSE', transactionCode: ' ' }), input({ paymentMethod: 'Bitcoin' }),
  ]) {
    assert.equal(applyCheckIn(state, bad, { now: NOW }).ok, false);
  }
  assert.equal(JSON.stringify(state), before);
});

test('check-out con saldo cero no genera movimientos ni exige método; habitación semilla sin extras', () => {
  const state = occupied([{ id: 1, description: 'Agua', amount: 3000, isPaid: true }]);
  const room = state.rooms[0];
  const r = applyCheckOut(state, 101, snap(room), {}, { now: NOW });
  assert.equal(r.ok, true);
  assert.equal(r.sales.length, 0);
  assert.equal(r.state.salesHistory.length, 1); // solo el hospedaje del check-in
  assert.deepEqual([r.state.rooms[0].status, r.state.rooms[0].cleanStatus, r.state.rooms[0].checkinDate], ['disponible', 'sucia', null]);

  const seed = baseState();
  const room202 = seed.rooms[2];
  assert.equal(pendingTotal(room202), 0);
  assert.equal(accommodationPaid(room202), 0);
  assert.equal(applyCheckOut(seed, 202, snap(room202), {}, { now: NOW }).ok, true);
});

test('check-out cobra solo pendientes, con método y referencia, y no repite', () => {
  const state = occupied([
    { id: 1, description: 'Agua', amount: 3000, isPaid: true },
    { id: 2, description: 'Cola', amount: '4.000', isPaid: false },
    { id: 3, description: 'Cola', amount: 4000, isPaid: false },
  ]);
  const room = state.rooms[0];
  assert.equal(pendingTotal(room), 8000);
  assert.equal(applyCheckOut(state, 101, snap(room), { method: 'Nequi', reference: '' }, { now: NOW }).ok, false);
  assert.equal(applyCheckOut(state, 101, snap(room), { method: 'Cripto', reference: 'x' }, { now: NOW }).ok, false);
  const r = applyCheckOut(state, 101, snap(room), { method: 'Nequi', reference: 'N9' }, { now: NOW });
  assert.equal(r.ok, true);
  assert.equal(r.sales.length, 2);
  assert.ok(r.sales.every(s => s.type === 'consumo' && s.method === 'Nequi' && s.reference === 'N9'));
  assert.equal(r.state.salesHistory.filter(s => s.type === 'hospedaje').length, 1);
  assert.equal(new Set(r.state.salesHistory.map(s => s.id)).size, 3);
  // segundo intento (doble clic): la habitación ya no está ocupada
  const again = applyCheckOut(r.state, 101, snap(room), { method: 'Nequi', reference: 'N9' }, { now: NOW });
  assert.equal(again.ok, false);
  assert.equal(again.state, undefined);
});

test('check-out rechaza si cambió el saldo o la estancia, sin mutación', () => {
  const state = occupied([{ id: 2, description: 'Cola', amount: 4000, isPaid: false }]);
  const before = JSON.stringify(state);
  const stale = snap(state.rooms[0]);
  state.rooms[0].extras.push({ id: 3, description: 'Agua', amount: 3000, isPaid: false });
  const changed = JSON.stringify(state);
  assert.equal(applyCheckOut(state, 101, stale, { method: 'Efectivo' }, { now: NOW }).ok, false);
  assert.equal(applyCheckOut(state, 101, { ...snap(state.rooms[0]), checkinDate: '2000-01-01T00:00:00.000Z' }, { method: 'Efectivo' }, { now: NOW }).ok, false);
  assert.equal(JSON.stringify(state), changed);
  assert.notEqual(before, changed);
});

test('resumen del día usa la fecha hotelera de Bogotá (medianoche)', () => {
  const before = Date.parse('2026-03-11T04:59:59Z'); // 23:59:59 del 10 en Bogotá
  const after = Date.parse('2026-03-11T05:00:00Z'); // 00:00:00 del 11
  assert.equal(hotelDate(before), '2026-03-10');
  assert.equal(hotelDate(after), '2026-03-11');
  const sales = [
    { id: 1, date: new Date(before).toISOString(), amount: 100, type: 'hospedaje' },
    { id: 2, date: new Date(after).toISOString(), amount: 40, type: 'consumo', description: 'Cobro Salida: Agua (Hab. 1)', item: 'Agua' },
    { id: 3, date: new Date(after).toISOString(), amount: 40, type: 'consumo', description: 'Agua' },
    { id: 4, date: 'no-fecha', amount: 999, type: 'hospedaje' },
  ];
  assert.deepEqual(summarizeDay(sales, before), { date: '2026-03-10', revenue: 100, count: 1, top: [] });
  assert.deepEqual(summarizeDay(sales, after), { date: '2026-03-11', revenue: 80, count: 2, top: [['Agua', 2]] });
});
