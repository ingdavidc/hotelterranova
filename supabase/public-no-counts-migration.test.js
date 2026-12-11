import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const admin = { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) };

test('la consulta pública no revela cupos y solo muestra habitaciones en servicio', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec([
    'create role anon', 'create role authenticated', 'create role service_role',
    'create schema auth', 'create table auth.users(id uuid primary key, email text)',
  ].join(';'));
  const files = (await readdir(new URL('./migrations/', import.meta.url))).filter(f => f.endsWith('.sql')).sort();
  for (const file of files) await db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));

  const rpc = async (name, op, token, data = {}) => (await db.query(
    'select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)])).rows[0].result;
  await db.query('insert into auth.users values ($1, $2)', [admin.auth, 'admin@example.com']);
  await rpc('terranova_team', 'bootstrap_admin', null, { authId: admin.auth, name: 'Persona admin', username: 'admin' });
  await rpc('terranova_team', 'session_start', admin.token, { authId: admin.auth });

  const write = data => ({ mode: 'example', requestId: randomUUID(), ...data });
  const room = (code, category, extra = {}) => rpc('terranova_reservations', 'room_create', admin.token,
    write({ code, category, capacity: 2, nightlyRate: 100000, amenities: ['fan'], ...extra }));
  await room('F-1', 'Ficticia doble');
  await room('F-2', 'Ficticia doble');
  const hidden = await room('F-3', 'Ficticia oculta');
  await rpc('terranova_reservations', 'room_update', admin.token, write({
    id: hidden.id, category: 'Ficticia oculta', capacity: 2, nightlyRate: 100000, amenities: ['fan'], active: false,
  }));

  const today = (await db.query("select to_char((now() at time zone 'America/Bogota')::date, 'YYYY-MM-DD') as d")).rows[0].d;
  const plus = days => new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
  const offer = await rpc('terranova_site', 'availability', null, { checkIn: plus(1), checkOut: plus(3), guests: 2 });

  const lists = ['categories', 'options', 'rateOptions'].filter(key => Array.isArray(offer[key]));
  assert.ok(lists.length >= 2, 'la respuesta conserva sus listas');
  for (const key of lists) {
    assert.ok(offer[key].length > 0, key);
    for (const item of offer[key]) {
      assert.equal('available' in item, false, key + ' no publica cupos');
      assert.equal(item.category, 'Ficticia doble', key + ' solo muestra habitaciones en servicio');
    }
  }
  assert.doesNotMatch(JSON.stringify(offer), /F-\d|"id"/);
});
