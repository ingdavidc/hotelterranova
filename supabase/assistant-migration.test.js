import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const admin = { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) };
const desk = { auth: '00000000-0000-4000-8000-000000000002', token: 'b'.repeat(64), role: 'reception' };

test('asistente: lectura pública, edición solo de Administración y versión', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec([
    'create role anon', 'create role authenticated', 'create role service_role',
    'create schema auth', 'create table auth.users(id uuid primary key, email text)',
  ].join(';'));
  for (const file of ['20261209123000_team.sql', '20261211010000_assistant.sql']) {
    await db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
  }
  const rpc = async (name, op, token, data = {}) => (await db.query(
    'select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)])).rows[0].result;
  const assistant = (op, data, person) => rpc('terranova_assistant', op, person?.token ?? null, data);

  for (const [name, person] of Object.entries({ admin, desk })) {
    await db.query('insert into auth.users values ($1, $2)', [person.auth, name + '@example.com']);
    if (!person.role) await rpc('terranova_team', 'bootstrap_admin', null, { authId: person.auth, name: 'Persona ' + name, username: name });
    else await rpc('terranova_team', 'staff_create', admin.token, { authId: person.auth, name: 'Persona ' + name, username: name, role: person.role });
    await rpc('terranova_team', 'session_start', person.token, { authId: person.auth });
    if (person.role) await rpc('terranova_team', 'password_complete', person.token);
  }
  const settings = { checkIn: '2:00 p. m.', services: ['Wi-Fi ficticio'], policies: { pets: 'Mascotas ficticias admitidas.' } };

  await t.test('solo service_role ejecuta el RPC y la tabla es privada', async () => {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec('set role ' + role);
      await assert.rejects(db.query('select settings from terranova.assistant_settings'), { code: '42501' });
      if (role !== 'service_role') await assert.rejects(assistant('public', {}), { code: '42501' });
      await db.exec('reset role');
    }
  });

  await t.test('sin datos guardados, la lectura pública devuelve versión cero', async () => {
    assert.deepEqual(await assistant('public', {}), { version: 0, settings: null });
  });

  await t.test('Recepción y visitantes no pueden leer la ficha interna ni guardar', async () => {
    await assert.rejects(assistant('get', {}, desk), { code: 'PT403' });
    await assert.rejects(assistant('save', { version: 0, settings }, desk), { code: 'PT403' });
    await assert.rejects(assistant('save', { version: 0, settings }), { code: 'PT401' });
  });

  await t.test('Administración guarda y la lectura pública no expone autor', async () => {
    assert.deepEqual(await assistant('save', { version: 0, settings }, admin), { ok: true, version: 1 });
    const pub = await assistant('public', {});
    assert.deepEqual(pub, { version: 1, settings });
    const internal = await assistant('get', {}, admin);
    assert.equal(internal.updatedBy, 'Persona admin');
  });

  await t.test('un guardado sobre una versión vieja se rechaza', async () => {
    await assert.rejects(assistant('save', { version: 0, settings }, admin), { code: 'PT409' });
    assert.equal((await assistant('save', { version: 1, settings: { ...settings, checkOut: '11:00 a. m.' } }, admin)).version, 2);
  });

  await t.test('rechaza campos desconocidos y formas inválidas', async () => {
    for (const bad of [{ secret: 'x' }, { services: 'Wi-Fi' }, { policies: { refunds: 'x' } }, { policies: [] }, { checkIn: 'x'.repeat(17000) }]) {
      await assert.rejects(assistant('save', { version: 2, settings: bad }, admin), { code: 'PT400' });
    }
    await assert.rejects(assistant('save', { version: '2', settings }, admin), { code: 'PT400' });
    await assert.rejects(assistant('borrar', {}, admin), { code: 'PT400' });
  });
});
