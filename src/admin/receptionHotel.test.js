import test from 'node:test';
import assert from 'node:assert/strict';
import { canArrive, receptionHotel } from './receptionHotel.js';

test('la reserva entra hasta la 1 p. m. de su salida', () => {
  const item = { checkIn: '2026-12-13', checkOut: '2026-12-14' };
  assert.equal(canArrive(item, { today: '2026-12-14', night: '2026-12-13' }), true);
  assert.equal(canArrive(item, { today: '2026-12-14', night: '2026-12-14' }), false);
  assert.equal(canArrive(item, { today: '2026-12-14' }), false);
  assert.equal(canArrive(item, { today: '2026-12-12', night: '2026-12-12' }), false);
});

test('de madrugada la primera noche es la que está en curso', () => {
  const board = { today: '2026-12-14', rooms: [], arrivals: [], items: [], stays: [] };
  const dawn = receptionHotel({ board: { ...board, arrivalDate: '2026-12-13' } });
  assert.equal(dawn.firstCheckOut, '2026-12-14');
  assert.equal(dawn.nightsLeft('2026-12-15'), 2);
  assert.equal(dawn.nightsLeft('2026-12-15', '2026-12-14'), 1);
  assert.equal(receptionHotel({ board }).firstCheckOut, '2026-12-15');
});

test('la salida cobra el día de más, o envía el motivo para no cobrarlo', async () => {
  const sent = [];
  const hotel = receptionHotel({
    board: { today: '2026-12-14', night: '2026-12-14', rooms: [], arrivals: [], items: [], shift: { id: 4, canOperate: true },
      stays: [{ id: 7, roomCode: '203', guestName: 'Ficticio', checkOut: '2026-12-14', account: { balance: 10000, paid: 0 } }] },
    records: { stays: [{ stayId: 7, late: { nights: 1, amount: 80000 } }] },
    send: async body => { sent.push(body); },
  });
  assert.equal(hotel.rooms[0].due, 90000);
  await hotel.checkOut('203', null, { method: 'Efectivo' }, {}, null);
  await hotel.checkOut('203', null, { method: 'Efectivo' }, {}, 'Salió a tiempo');
  assert.deepEqual(sent.map(body => [body.expectedLate, body.waiveLate, body.payment.lines[0].amount]),
    [[80000, undefined, 90000], [80000, 'Salió a tiempo', 10000]]);
});
