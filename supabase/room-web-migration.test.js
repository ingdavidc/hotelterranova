import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const people = {
  admin: { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) },
  desk: { auth: '00000000-0000-4000-8000-000000000002', token: 'b'.repeat(64), role: 'reception' },
};
const { admin, desk } = people;

// En producción pueden faltar las migraciones públicas opcionales: se prueba con y sin ellas.
for (const skipped of [[], ['20261211060000_public_no_counts.sql', '20261212150000_public_catalog.sql']]) {
  test('habitaciones publicadas en la web' + (skipped.length ? ' (sin migraciones opcionales)' : ''), async t => {
    const db = await PGlite.create();
    t.after(() => db.close());
    await db.exec(['create role anon', 'create role authenticated', 'create role service_role',
      'create schema auth', 'create table auth.users(id uuid primary key, email text)'].join(';'));
    const files = (await readdir(new URL('./migrations/', import.meta.url))).filter(f => f.endsWith('.sql') && !skipped.includes(f)).sort();
    for (const file of files) await db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
    await db.exec("update terranova.cash_config set mode = 'real' where true");
    const rpc = async (name, op, token, data = {}) => {
      await db.exec('set role service_role');
      try {
        return (await db.query('select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)])).rows[0].result;
      } finally { await db.exec('reset role'); }
    };
    for (const [name, person] of Object.entries(people)) {
      await db.query('insert into auth.users values ($1, $2)', [person.auth, name + '@example.com']);
      if (!person.role) await rpc('terranova_team', 'bootstrap_admin', null, { authId: person.auth, name: 'Persona ' + name, username: name });
      else await rpc('terranova_team', 'staff_create', admin.token, { authId: person.auth, name: 'Persona ' + name, username: name, role: person.role });
      await rpc('terranova_team', 'session_start', person.token, { authId: person.auth });
      if (person.role) await rpc('terranova_team', 'password_complete', person.token);
    }
    const write = data => ({ mode: 'real', requestId: randomUUID(), ...data });
    const room = async (code, category) => (await rpc('terranova_reservations', 'room_create', admin.token,
      write({ code, category, capacity: 2, nightlyRate: 80000, amenities: ['fan'] }))).id;
    const a = await room('201', 'Doble');
    const b = await room('202', 'Doble');
    const suite = await room('301', 'Suite');
    const stay = { checkIn: '2099-12-10', checkOut: '2099-12-11', guests: 2 };
    const web = async () => (await rpc('terranova_site', 'availability', null, stay)).rateOptions.map(item => item.category);
    const catalog = async () => (await rpc('terranova_catalog', 'public', null)).rooms.map(item => item.category);
    const staff = async () => (await rpc('terranova_reservations', 'availability', desk.token, stay)).rooms.map(item => item.code);
    const show = (id, visible, person = admin) => rpc('terranova_room_web', 'save', person.token, write({ id, visible }));
    const ask = (category, name = 'Web Ficticia') => rpc('terranova_site', 'request', null, { ...write(stay), category, guestName: name,
      contact: 'web@example.com', clientHash: 'e'.repeat(64), amenities: ['fan'], extras: [],
      expectedNightlyRate: 80000, expectedExtrasTotal: 0, expectedExtraPrices: {} });
    const chat = await rpc('terranova_bot', 'inbound', null, { chatKey: '573009998877@s.whatsapp.net', phone: '573009998877', name: 'Ana', text: 'Hola', externalId: 'w1' });
    const propose = category => rpc('terranova_proposals', 'propose', null, { ...stay, id: chat.id, requestId: randomUUID(), category, guestName: 'Bot Ficticio',
      amenities: ['fan'], extras: [], expectedNightlyRate: 80000, expectedExtraPrices: {}, expectedExtrasTotal: 0 });

    await t.test('al aplicar, todas siguen publicadas', async () => {
      assert.deepEqual(await web(), ['Doble', 'Suite']);
      assert.deepEqual(await catalog(), ['Doble', 'Suite']);
      assert.ok((await rpc('terranova_reservations', 'rooms', admin.token)).rooms.every(item => item.webVisible === true));
    });

    await t.test('ocultar la quita de la web y del bot, no de Recepción', async () => {
      assert.deepEqual(await show(suite, false), { id: suite, webVisible: false });
      assert.deepEqual(await web(), ['Doble']);
      assert.deepEqual(await catalog(), ['Doble']);
      assert.deepEqual(await staff(), ['201', '202', '301']);
      await assert.rejects(ask('Suite'), { code: 'PT409' });
      await assert.rejects(propose('Suite'), { code: 'PT409' });
      await rpc('terranova_reservations', 'confirm', desk.token, write({ ...stay, checkIn: '2099-11-01', checkOut: '2099-11-02', roomId: suite, guestName: 'Directa', expectedNightlyRate: 80000 }));
    });

    await t.test('una categoría sigue en la web mientras tenga una publicada; el bot sugiere esa', async () => {
      await show(a, false);
      assert.deepEqual(await web(), ['Doble']);
      await propose('Doble');
      assert.equal((await rpc('terranova_proposals', 'list', desk.token)).proposals[0].room.code, '202');
      assert.deepEqual(await staff(), ['201', '202', '301'], 'el filtro público no queda activo');
    });

    await t.test('una solicitud ya recibida se puede confirmar en una habitación oculta', async () => {
      await ask('Doble');
      await show(b, false);
      assert.deepEqual([await web(), await catalog()], [[], []]);
      const request = (await rpc('terranova_site', 'requests', desk.token)).requests.find(item => item.guestName === 'Web Ficticia');
      await rpc('terranova_site', 'request_confirm', desk.token, write({ id: request.id, roomId: a, expectedNightlyRate: 80000 }));
    });

    await t.test('editar la habitación conserva la elección y volver a publicar la devuelve', async () => {
      await rpc('terranova_reservations', 'room_update', admin.token, write({ id: suite, category: 'Suite', capacity: 2, nightlyRate: 90000, amenities: ['fan'], active: true }));
      assert.deepEqual(await web(), []);
      await show(suite, true);
      assert.deepEqual(await web(), ['Suite']);
    });

    await t.test('solo Administración, con datos válidos', async () => {
      await assert.rejects(show(a, true, desk), { code: 'PT403' });
      await assert.rejects(show(a, 'si'), { code: 'PT400' });
      await assert.rejects(show(99999, true), { code: 'PT404' });
      await assert.rejects(rpc('terranova_room_web', 'save', admin.token, { mode: 'example', id: a, visible: true }), { code: 'PT409' });
      for (const role of ['anon', 'authenticated']) {
        await db.exec('set role ' + role);
        for (const name of ['terranova_room_web', 'terranova_site', 'terranova_proposals', 'terranova_catalog']) {
          await assert.rejects(db.query('select public.' + name + "('x')"), { code: '42501' }, name);
        }
        await db.exec('reset role');
      }
    });
  });
}
