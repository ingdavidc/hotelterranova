import test from 'node:test';
import assert from 'node:assert/strict';
import { registerNew, splitRequests } from './reservationAlerts.js';

test('separa las reservas del bot de las solicitudes de la web', () => {
  const requests = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.deepEqual(splitRequests(requests, [{ id: 2 }]), { chat: 1, web: 2 });
  assert.deepEqual(splitRequests([], []), { chat: 0, web: 0 });
  // Una propuesta decidida entre las dos consultas no se cuenta.
  assert.deepEqual(splitRequests([{ id: 1 }], [{ id: 2 }]), { chat: 0, web: 1 });
});

test('cada solicitud se avisa una sola vez, aunque otra se decida al mismo tiempo', () => {
  const seen = new Set();
  assert.equal(registerNew(seen, []), false);
  assert.equal(registerNew(seen, [{ id: 1 }]), true);
  assert.equal(registerNew(seen, [{ id: 1 }]), false);
  assert.equal(registerNew(seen, [{ id: 2 }]), true);
  assert.equal(registerNew(seen, []), false);
});
