// Códigos ISO 3166-1 alfa-2. El nombre en español lo pone el navegador.
const COUNTRY_CODES = ('AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ '
  + 'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR '
  + 'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP '
  + 'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ '
  + 'NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW '
  + 'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ '
  + 'UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW').split(' ');

const countryNames = new Intl.DisplayNames(['es-CO', 'es'], { type: 'region' });
export const countryName = code => (code ? countryNames.of(code) : '');

/** Colombia y Venezuela primero; el resto en orden alfabético. */
export const COUNTRIES = [
  ...['CO', 'VE'].map(code => [code, countryName(code)]),
  ...COUNTRY_CODES.filter(code => code !== 'CO' && code !== 'VE').map(code => [code, countryName(code)])
    .sort((a, b) => a[1].localeCompare(b[1], 'es')),
];

export const ID_TYPES = {
  CC: 'Cédula de ciudadanía', TI: 'Tarjeta de identidad', RC: 'Registro civil', CE: 'Cédula de extranjería',
  PA: 'Pasaporte', PPT: 'Permiso por Protección Temporal (PPT)', PEP: 'Permiso Especial de Permanencia (PEP)', DE: 'Documento extranjero',
};

export const FIELD_LABELS = {
  firstNames: 'nombres', lastNames: 'apellidos', idType: 'tipo de documento', idNumber: 'número de documento',
  nationality: 'nacionalidad', birthDate: 'fecha de nacimiento', residence: 'ciudad de residencia',
  origin: 'procedencia', destination: 'próximo destino',
};

export const REPORTS = { tra: 'TRA', sire_in: 'SIRE · entrada', sire_out: 'SIRE · salida' };

/** Reportes que le corresponden a un huésped: la TRA siempre; el SIRE si es extranjero, y su salida cuando ya salió. */
export function requiredReports(guest) {
  return ['tra', ...(guest.foreign ? ['sire_in', ...(guest.checkOut ? ['sire_out'] : [])] : [])];
}

/** Lo que falta por hacer: datos, reportes sin marcar y reportes cuyos datos cambiaron después. */
export function reportStatus(guest) {
  const required = requiredReports(guest);
  const missing = [...new Set([...guest.missing.tra, ...(guest.foreign ? guest.missing.sire : [])])];
  const pending = required.filter(kind => !guest.marks[kind]);
  const changed = required.filter(kind => guest.marks[kind]?.changed);
  return { required, missing, pending, changed, done: !missing.length && !pending.length && !changed.length };
}

/** ¿Ya se puede marcar este reporte? El servidor lo vuelve a comprobar. */
export const canMark = (guest, kind) => guest.missing[kind === 'tra' ? 'tra' : 'sire'].length === 0;
