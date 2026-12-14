import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const admin = { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) };

test('el catálogo público resume por categoría las habitaciones en servicio, sin cupos ni números', async t => {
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
  const save = (op, data) => rpc('terranova_reservations', op, admin.token, write({ capacity: 2, nightlyRate: 80000, ...data }));
  const catalog = () => rpc('terranova_catalog', 'public', null);
  assert.deepEqual(await catalog(), { example: true, currency: 'COP', rooms: [] });

  const category = 'Ficticia sencilla';
  const air = ['fan', 'air_conditioning'];
  const first = await save('room_create', { code: 'F-1', category, amenities: air });
  await save('room_create', { code: 'F-2', category, capacity: 3, nightlyRate: 95000, amenities: [...air, 'jacuzzi'] });
  const price = prices => rpc('terranova_prices', 'save', admin.token, { mode: 'example', prices });
  await price({ breakfast: 12000, jacuzzi: 50000, companion: 15000, short_stay: 40000 });
  const hidden = await save('room_create', { code: 'F-3', category: 'Ficticia oculta', amenities: air });
  await save('room_update', { id: hidden.id, category: 'Ficticia oculta', amenities: air, active: false });

  assert.deepEqual((await catalog()).rooms, [{
    category, capacity: 3, nightlyRateFrom: 80000,
    amenities: ['fan', 'air_conditioning', 'jacuzzi'], sharedAmenities: ['fan', 'air_conditioning'],
    extraPrices: { breakfast: 12000, jacuzzi: 50000 }, sharedExtras: ['breakfast'],
    unpriced: ['air_conditioning'],
  }]);

  // Un cambio en Habitaciones o en Precios se ve de inmediato.
  await save('room_update', { id: first.id, category, nightlyRate: 70000, amenities: air, active: true });
  await price({ breakfast: 10000, air_conditioning: 20000 });
  const [updated] = (await catalog()).rooms;
  assert.equal(updated.nightlyRateFrom, 70000);
  assert.deepEqual(updated.extraPrices, { breakfast: 10000, air_conditioning: 20000, jacuzzi: 50000 });
  assert.deepEqual([updated.sharedExtras, updated.unpriced], [['air_conditioning', 'breakfast'], []]);

  await assert.rejects(rpc('terranova_catalog', 'list', null), { code: 'PT400' });
  for (const [role, allowed] of [['anon', false], ['authenticated', false], ['service_role', true]]) {
    const { rows } = await db.query("select has_function_privilege($1, 'public.terranova_catalog(text, text, jsonb)', 'execute') as ok", [role]);
    assert.equal(rows[0].ok, allowed, role);
  }
});
