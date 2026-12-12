import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

// La API de Supabase rechaza UPDATE y DELETE sin WHERE (pg-safeupdate); PGlite no lo hace, así que se revisa el texto.
// 20261211020000 ya está aplicada: su caso lo corrige 20261211220000_whatsapp_command_where.sql.
const CORRECTED = { '20261211020000_whatsapp_bot.sql': 1 };

test('las migraciones no tienen UPDATE ni DELETE sin WHERE', async () => {
  const folder = new URL('./migrations/', import.meta.url);
  for (const file of await readdir(folder)) {
    const sql = (await readFile(new URL(file, folder), 'utf8')).replace(/--[^\n]*/g, '');
    const found = [...sql.matchAll(/\b(?:update\s+terranova\.\w+(?:\s+\w+)?\s+set|delete\s+from\s+terranova\.\w+)\b[^;]*;/gi)]
      .filter(([statement]) => !/\bwhere\b/i.test(statement));
    assert.equal(found.length, CORRECTED[file] ?? 0, file + ': ' + found.map(([statement]) => statement).join('\n'));
  }
});
