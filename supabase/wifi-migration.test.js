import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const admin = { auth: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) };
const KEY = 'd'.repeat(64);
const NEW = '20261214150000_wifi_pins.sql';

// En producción pueden faltar las migraciones públicas opcionales: se prueba con y sin ellas.
for (const skipped of [[], ['20261211060000_public_no_counts.sql', '20261212150000_public_catalog.sql']]) {
  test('PIN de wifi y bienvenida' + (skipped.length ? ' (sin migraciones opcionales)' : ''), async t => {
    const db = await PGlite.create();
    t.after(() => db.close());
    await db.exec(['create role anon', 'create role authenticated', 'create role service_role',
      'create schema auth', 'create table auth.users(id uuid primary key, email text)'].join(';'));
    const files = (await readdir(new URL('./migrations/', import.meta.url))).filter(f => f.endsWith('.sql') && f <= NEW && !skipped.includes(f)).sort();
    for (const file of files) await db.exec(await readFile(new URL('./migrations/' + file, import.meta.url), 'utf8'));
    await db.query('insert into terranova.wifi_router (key_hash) values ($1)', [KEY]);

    // Como en producción: cada llamada llega con el rol del servidor, sin permisos sobre las tablas.
    const rpc = async (name, op, token, data = {}) => {
      await db.exec('set role service_role');
      try {
        return (await db.query('select public.' + name + '($1, $2, $3::jsonb) as result', [op, token, JSON.stringify(data)])).rows[0].result;
      } finally { await db.exec('reset role'); }
    };
    let mode = 'real';
    const write = name => (op, data) => rpc(name, op, admin.token, { mode, ...data, requestId: randomUUID() });
    const reception = write('terranova_reception');
    const reserve = write('terranova_reservations');
    const pins = async () => (await rpc('terranova_wifi', 'pins', null, { keyHash: KEY })).pins;
    const messages = async () => (await db.query(`select m.body, m.status, m.author_name, c.chat_key, c.status as chat, c.id
      from terranova.conversation_messages m join terranova.conversations c on c.id = m.conversation_id
      where m.author_type = 'staff' order by m.id`)).rows;

    await db.query('insert into auth.users values ($1, $2)', [admin.auth, 'admin@example.com']);
    await rpc('terranova_team', 'bootstrap_admin', null, { authId: admin.auth, name: 'Persona Admin', username: 'admin' });
    await rpc('terranova_team', 'session_start', admin.token, { authId: admin.auth });
    const { today, tomorrow } = (await db.query(`select to_char(d, 'YYYY-MM-DD') as today, to_char(d + 1, 'YYYY-MM-DD') as tomorrow
      from (select (now() at time zone 'America/Bogota')::date as d) x`)).rows[0];
    const spanish = (await db.query('select terranova.spanish_day($1::date) as d', [tomorrow])).rows[0].d;
    const holder = { name: 'ANA FICTICIA', idType: 'CC', idNumber: '000999', origin: 'Ciudad Ficticia', travelReason: 'Turismo', phoneCode: '+57', phone: '300 555 1234' };
    const room = async code => (await reserve('room_create', { code, category: 'Ficticia', capacity: 2, nightlyRate: 80000 })).id;
    const arrive = async (roomId, data = {}, direct = {}) => reception('arrival', {
      holder: { ...holder, ...data }, companions: [], inventory: { tv: false, ac: false, keys: 0, other: '' },
      direct: { roomId, checkOut: tomorrow, expectedNightlyRate: 80000, agreedTotal: 80000, ...direct },
    });
    const leave = async stayId => {
      const { rows } = await db.query(`select terranova.cash_balance(folio_id)::int as b from terranova.stays where id = $1`, [stayId]);
      const shiftId = (await db.query(`select id from terranova.cash_shifts where closed_at is null`)).rows[0].id;
      return reception('departure', { stayId, expectedOverstay: 0, payment: { shiftId, lines: [{ method: 'cash', amount: rows[0].b }] } });
    };

    await t.test('en modo de ejemplo no abre el wifi ni escribe a nadie', async () => {
      mode = 'example';
      await arrive(await room('E-1'));
      assert.deepEqual(await pins(), []);
      assert.deepEqual(await messages(), []);
      mode = 'real';
      await db.exec("update terranova.cash_config set mode = 'real' where true");
    });
    await rpc('terranova_cash_v2', 'shift_open', admin.token, { mode, requestId: randomUUID(), openingAmount: 0 });
    await rpc('terranova_assistant', 'save', admin.token, { version: 0, settings: { checkOut: '11:00 a. m.', services: ['Parqueadero', 'Cafetería'] } });
    const [r1, r2, r3] = [await room('R-1'), await room('R-2'), await room('R-3')];

    let first;
    await t.test('al ingresar: PIN activo y un mensaje en la cola del bot', async () => {
      first = await arrive(r1);
      assert.deepEqual(await pins(), [first.wifiPin]);
      const [welcome, ...rest] = await messages();
      assert.equal(rest.length, 0);
      assert.equal(welcome.body, `¡Hola, Ana! Te damos la bienvenida al Hotel Terranova.\n\nEstás en la habitación R-1. Tu salida es el ${spanish}. Hora de salida: 11:00 a. m.`
        + `\n\nPara el wifi, conéctate a la red *HOTEL TERRANOVA* y escribe este PIN: *${first.wifiPin}*. Sirve para 3 equipos a la vez y funciona hasta tu salida.`
        + '\n\nEn el hotel tienes: Parqueadero, Cafetería.\n\nSi necesitas algo, escríbeme por aquí.');
      assert.deepEqual([welcome.status, welcome.chat_key, welcome.chat], ['pending', '573005551234@s.whatsapp.net', 'bot']);
      const sync = await rpc('terranova_bot', 'sync', null, { status: 'connected', acks: [] });
      assert.equal(sync.outbox[0].body, welcome.body);
      assert.equal(sync.outbox[0].chatKey, '573005551234@s.whatsapp.net');
      const { guest } = await rpc('terranova_bot', 'inbound', null, { chatKey: '573005551234@s.whatsapp.net', phone: '573005551234', name: 'Ana', text: 'Gracias', externalId: 'x1' });
      assert.deepEqual([guest.stay.wifiNetwork, guest.stay.wifiPin], ['HOTEL TERRANOVA', first.wifiPin]);
    });

    await t.test('al salir: PIN fuera y la bienvenida pendiente no se envía', async () => {
      await leave(first.id);
      assert.deepEqual(await pins(), []);
      assert.equal((await messages())[0].status, 'discarded');
    });

    await t.test('sin celular válido ingresa igual, sin mensaje; el rato dice su hora', async () => {
      const landline = await arrive(r2, { phone: '6078891234' });
      assert.equal((await messages()).length, 1);
      await rpc('terranova_prices', 'save', admin.token, { mode, requestId: randomUUID(), prices: { short_stay: 40000 } });
      const rato = await arrive(r3, { phone: '3005550000' }, { shortStay: true, agreedTotal: 40000 });
      assert.deepEqual(await pins(), [landline.wifiPin, rato.wifiPin].sort());
      assert.match((await messages())[1].body, /Tu rato de 3 horas va hasta las \d{1,2}:\d{2} [ap]\. m\. Si te pasas/);
      assert.ok(today);
    });

    await t.test('un huésped que ya escribió la recibe en su mismo chat', async () => {
      await db.exec("update terranova.rooms set clean_status = 'clean' where clean_status = 'dirty'");
      await rpc('terranova_bot', 'inbound', null, { chatKey: '99887766554433@lid', phone: '573007770000', name: 'Otra', text: 'Hola', externalId: 'x2' });
      await arrive(await room('R-4'), { phone: '3007770000' });
      assert.equal((await messages()).at(-1).chat_key, '99887766554433@lid');
    });

    await t.test('un fallo del mensaje no impide el ingreso', async () => {
      await db.exec("alter table terranova.stay_welcomes add constraint falla check (false) not valid");
      const before = (await messages()).length;
      const stay = await arrive(await room('R-5'), { phone: '3008880000' });
      assert.ok((await pins()).includes(stay.wifiPin));
      assert.equal((await messages()).length, before);
    });

    await t.test('permisos', async () => {
      await assert.rejects(rpc('terranova_wifi', 'pins', null, { keyHash: 'e'.repeat(64) }), { code: 'PT401' });
      await assert.rejects(rpc('terranova_wifi', 'pins', null), { code: 'PT401' });
      await assert.rejects(rpc('terranova_wifi', 'otra', null, { keyHash: KEY }), { code: 'PT400' });
      for (const role of ['anon', 'authenticated']) {
        await db.exec('set role ' + role);
        await assert.rejects(db.query("select public.terranova_wifi('pins', null, '{}')"), { code: '42501' });
        await db.exec('reset role');
      }
    });
  });
}
