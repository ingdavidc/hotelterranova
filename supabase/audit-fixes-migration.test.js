import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const admin = { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) };
const optional = ['20261211060000_public_no_counts.sql', '20261212150000_public_catalog.sql'];

for (const skipped of [[], optional]) {
  test('correcciones de la auditoría' + (skipped.length ? ' (sin migraciones opcionales)' : ''), async t => {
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
    await db.query('insert into auth.users values ($1, $2)', [admin.auth, 'admin@example.com']);
    await rpc('terranova_team', 'bootstrap_admin', null, { authId: admin.auth, name: 'Persona Ficticia', username: 'admin' });
    await rpc('terranova_team', 'session_start', admin.token, { authId: admin.auth });

    await t.test('el ingreso se frena por origen y cuenta, y se libera al acertar o a los 15 minutos', async () => {
      const [here, there] = ['1'.repeat(64), '2'.repeat(64)];
      const attempt = (client, username) => rpc('terranova_login_guard', 'attempt', null, { client, username });
      for (let i = 0; i < 8; i++) await attempt(here, 'Admin');
      await assert.rejects(attempt(here, 'admin'), { code: 'PT429' });
      await attempt(there, 'admin');
      await attempt(here, 'otra');
      await rpc('terranova_login_guard', 'success', null, { client: here, username: 'admin' });
      for (let i = 0; i < 8; i++) await attempt(here, 'admin');
      await assert.rejects(attempt(here, 'admin'), { code: 'PT429' });
      await db.exec("update terranova.login_attempts set started_at = now() - interval '16 minutes' where true");
      await attempt(here, 'admin');
      // Muchos orígenes contra una sola cuenta.
      let blocked = 0;
      for (let i = 0; i < 70; i++) await attempt(String(i).padStart(64, '0'), 'admin').catch(error => { blocked += error.code === 'PT429' ? 1 : 0; });
      assert.ok(blocked >= 9, 'bloqueados: ' + blocked);
      // Un origen contra muchas cuentas.
      blocked = 0;
      for (let i = 0; i < 45; i++) await attempt('3'.repeat(64), 'cuenta' + i).catch(error => { blocked += error.code === 'PT429' ? 1 : 0; });
      assert.equal(blocked, 5);
      await assert.rejects(rpc('terranova_login_guard', 'attempt', null, { client: 'x', username: 'admin' }), { code: 'PT400' });
      for (const role of ['anon', 'authenticated']) {
        const { rows } = await db.query("select has_function_privilege($1, 'public.terranova_login_guard(text, text, jsonb)', 'execute') as f, has_function_privilege($1, 'public.terranova_bot(text, text, jsonb)', 'execute') as b, has_table_privilege($1, 'terranova.login_attempts', 'select') as t", [role]);
        assert.deepEqual(rows[0], { f: false, b: false, t: false });
      }
    });

    await t.test('una salida vencida sin registrar no deja cupo desde hoy', async () => {
      const write = data => ({ mode: 'real', requestId: randomUUID(), ...data });
      const room = (await rpc('terranova_reservations', 'room_create', admin.token,
        write({ code: '201', category: 'Doble', capacity: 2, nightlyRate: 80000, amenities: [] }))).id;
      const day = async n => (await db.query("select to_char((now() at time zone 'America/Bogota')::date + $1::int, 'YYYY-MM-DD') as d", [n])).rows[0].d;
      const free = async (from, to) => {
        const query = { checkIn: await day(from), checkOut: await day(to), guests: 1 };
        const staff = (await rpc('terranova_reservations', 'availability', admin.token, query)).rooms.length;
        const web = (await rpc('terranova_site', 'availability', null, query)).rateOptions.length;
        assert.equal(staff, web);
        return staff;
      };
      await rpc('terranova_reception', 'arrival', admin.token, write({
        direct: { roomId: room, checkOut: await day(1), expectedNightlyRate: 80000, agreedTotal: 80000 },
        holder: { name: 'Huésped Ficticio', idType: 'CC', idNumber: '00000', origin: 'Ficticia', travelReason: 'Otro', phoneCode: '+57', phone: '3000000000' },
        companions: [], inventory: { tv: false, ac: false, keys: 0, other: '' },
      }));
      const shift = async days => {
        await db.exec('alter table terranova.reservations disable trigger user');
        await db.exec(`update terranova.reservations set check_in = check_in - ${days}, check_out = check_out - ${days} where true;
          delete from terranova.reservation_nights where true;`);
        await db.exec('alter table terranova.reservations enable trigger user');
      };
      await shift(1); // la salida es hoy: la habitación sigue ofreciéndose, como hasta ahora
      assert.equal(await free(0, 1), 1);
      await shift(1); // la salida era ayer
      assert.equal(await free(0, 1), 0);
      assert.equal(await free(1, 2), 1);
    });

    await t.test('el mensaje que esperó un día no se envía; el reciente sí', async () => {
      await db.exec("update terranova.conversation_messages set status = 'discarded' where status = 'pending'");
      const chat = await rpc('terranova_bot', 'inbound', null, { chatKey: '573000000001@s.whatsapp.net', phone: '573000000001', name: 'Ficticio', text: 'Hola', externalId: 'a1' });
      await rpc('terranova_conversations', 'claim', admin.token, { id: chat.id, expectedRevision: chat.revision });
      for (const body of ['Viejo', 'Nuevo']) await rpc('terranova_conversations', 'reply', admin.token, { id: chat.id, expectedRevision: chat.revision + 1, requestId: randomUUID(), body });
      await db.exec("update terranova.conversation_messages set created_at = now() - interval '25 hours' where body = 'Viejo'");
      const { outbox } = await rpc('terranova_bot', 'sync', null, { status: 'connected' });
      assert.deepEqual(outbox.map(item => item.body), ['Nuevo']);
      const { messages } = await rpc('terranova_conversations', 'detail', admin.token, { id: chat.id });
      assert.equal(messages.find(item => item.body === 'Viejo').status, 'failed');
    });
  });
}
