import test from 'node:test';
import assert from 'node:assert/strict';
import { floorName, floorOf, groupByFloor } from './floors.js';

test('el piso sale del comienzo del número', () => {
  assert.deepEqual(['101', '201', '299', 305, 'A-401', '1002', '1210', '5'].map(floorOf), [1, 2, 2, 3, 4, 10, 12, 5]);
  assert.deepEqual(['Suite', '', '012'].map(floorOf), [null, null, null]);
  assert.deepEqual([1, 2, 3, 10, 12, null].map(floorName),
    ['Primer piso', 'Segundo piso', 'Tercer piso', 'Décimo piso', 'Piso 12', 'Otras habitaciones']);
});

test('agrupa de abajo hacia arriba y ordena por número, sin perder habitaciones ni tocar la lista', () => {
  const rooms = ['305', '202', 'Suite', '1001', '201', '301'].map((code, id) => ({ id, code }));
  const before = structuredClone(rooms);
  assert.deepEqual(groupByFloor(rooms).map(({ name, rooms: list }) => [name, list.map(room => room.code)]), [
    ['Segundo piso', ['201', '202']], ['Tercer piso', ['301', '305']], ['Décimo piso', ['1001']], ['Otras habitaciones', ['Suite']],
  ]);
  assert.deepEqual(rooms, before);
  assert.deepEqual(groupByFloor([]), []);
});

test('puede respetar la prioridad recibida; la demo usa el id como número', () => {
  assert.deepEqual(groupByFloor([{ id: '205' }, { id: '201' }], { keepOrder: true })[0].rooms.map(room => room.id), ['205', '201']);
});
