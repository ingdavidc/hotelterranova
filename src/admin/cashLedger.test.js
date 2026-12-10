import test from 'node:test';
import assert from 'node:assert/strict';
import { createCashSender, csvCell } from './cashLedger.js';

test('el CSV neutraliza fórmulas en texto y conserva los valores numéricos', () => {
  for (const text of ['=1+1', '+57', '-2', '@SUM(A1)', '  =A1', '\tdato']) {
    assert.ok(csvCell(text).startsWith('"\''), text);
  }
  assert.equal(csvCell(-500), '"-500"');
  assert.equal(csvCell('Hab. "201"'), '"Hab. ""201"""');
});

test('un reintento incierto reutiliza la clave; un éxito o rechazo la renueva', async () => {
  const seen = [];
  const outcomes = [{ status: 503 }, null, { status: 409 }, null];
  let next = 0;
  const send = createCashSender(async body => {
    seen.push(body.requestId);
    const failure = outcomes.shift();
    if (failure) throw failure;
    return {};
  }, () => 'id-' + (next += 1));
  const body = { action: 'charge_add', amount: 1 };
  await assert.rejects(send(body));
  await send(body);
  await assert.rejects(send(body));
  await send(body);
  assert.deepEqual(seen, ['id-1', 'id-1', 'id-2', 'id-3']);
});

test('un reintento tras recargar conserva el UUID sin guardar valores del folio en el navegador', async () => {
  const saved = new Map();
  const storage = {
    getItem: key => saved.get(key),
    setItem: (key, val) => saved.set(key, val),
    removeItem: key => saved.delete(key),
  };
  const body = { action: 'folio_open', label: 'Huésped de ejemplo', reference: 'VAC-300' };
  const first = createCashSender(async input => {
    assert.equal(input.requestId, 'fixture-primero');
    throw new Error('Sin respuesta');
  }, () => 'fixture-primero', storage);
  await assert.rejects(first(body, 1), /Sin respuesta/);
  assert.doesNotMatch(JSON.stringify([...saved]), /VAC-300|Huésped/);

  const second = createCashSender(async input => input.requestId, () => 'fixture-nuevo', storage);
  assert.equal(await second(body, 2), 'fixture-nuevo');
  assert.equal(await second(body, 1), 'fixture-primero');
  assert.equal(saved.size, 0);
});
