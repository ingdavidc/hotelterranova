import test from 'node:test';
import assert from 'node:assert/strict';
import { signOutStep, usesCashSession } from './cashSession.js';
import { MODULES, canAccess } from './roles.js';

test('solo Recepción con la cuenta activada empieza y termina en Caja', () => {
  assert.equal(usesCashSession({ role: 'reception', mustChangePassword: false }), true);
  assert.equal(usesCashSession({ role: 'reception', mustChangePassword: true }), false);
  for (const user of [{ role: 'admin' }, { role: 'housekeeping' }, null, undefined]) assert.equal(usesCashSession(user), false);
  assert.equal(canAccess('reception', MODULES.cash.path, { managed: true }), true);
});

test('el cierre de sesión pide arqueo solo con un turno propio abierto', () => {
  assert.equal(signOutStep({ current: null }), 'leave');
  assert.equal(signOutStep({ current: { mine: false, summary: null } }), 'leave');
  assert.equal(signOutStep({ current: { mine: true, summary: { pending: 0 } } }), 'count');
  assert.equal(signOutStep({ current: { mine: true, summary: { pending: 2 } } }), 'blocked');
});
