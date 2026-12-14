import test from 'node:test';
import assert from 'node:assert/strict';
import { COUNTRIES, canMark, countryName, reportStatus, requiredReports } from './reportStatus.js';

const guest = changes => ({ foreign: false, checkOut: null, missing: { tra: [], sire: [] }, marks: {}, ...changes });
const mark = { by: 'Persona Ficticia', changed: false };

test('países: Colombia y Venezuela primero, sin repetidos y con nombre', () => {
  assert.deepEqual(COUNTRIES.slice(0, 2), [['CO', 'Colombia'], ['VE', 'Venezuela']]);
  assert.equal(new Set(COUNTRIES.map(([code]) => code)).size, COUNTRIES.length);
  assert.ok(COUNTRIES.every(([code, name]) => /^[A-Z]{2}$/.test(code) && name && name !== code));
  assert.equal(countryName(''), '');
});

test('el SIRE solo aplica a extranjeros y su salida cuando ya salieron', () => {
  assert.deepEqual(requiredReports(guest()), ['tra']);
  assert.deepEqual(requiredReports(guest({ foreign: true })), ['tra', 'sire_in']);
  assert.deepEqual(requiredReports(guest({ foreign: true, checkOut: '2026-12-14' })), ['tra', 'sire_in', 'sire_out']);
});

test('a un colombiano no se le piden los datos del SIRE', () => {
  const person = guest({ missing: { tra: ['residence'], sire: ['birthDate'] } });
  assert.deepEqual(reportStatus(person).missing, ['residence']);
  assert.deepEqual(reportStatus({ ...person, foreign: true }).missing, ['residence', 'birthDate']);
});

test('queda listo solo con todo marcado y sin cambios posteriores', () => {
  const person = guest({ foreign: true, marks: { tra: mark } });
  assert.deepEqual(reportStatus(person).pending, ['sire_in']);
  assert.equal(reportStatus({ ...person, marks: { tra: mark, sire_in: mark } }).done, true);
  const changed = reportStatus({ ...person, marks: { tra: mark, sire_in: { ...mark, changed: true } } });
  assert.deepEqual([changed.changed, changed.done], [['sire_in'], false]);
});

test('cada reporte mira sus propios datos', () => {
  const person = guest({ foreign: true, missing: { tra: [], sire: ['birthDate'] } });
  assert.equal(canMark(person, 'tra'), true);
  assert.equal(canMark(person, 'sire_in'), false);
});
