'use strict';

function normalize(text = '') {
  return String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
}

/** Oculta datos sensibles antes de enviarlos a la IA o guardarlos. */
function redact(text) {
  return String(text).slice(0, 1200)
    .replace(/https?:\/\/\S+|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[dato omitido]')
    .replace(/\bTNV-[\da-f]{4,20}\b/gi, '[radicado]')
    .replace(/\b\d(?:[ -]?\d){7,}\b/g, '[dato omitido]')
    .replace(/\b((?:pin|clave|contrase[ñn]a|c[oó]digo|referencia|transacci[oó]n|tarjeta|cvv|cc|c[eé]dula|pasaporte)\s*[:#=]?\s*)(?=[\w-]*\d)[\w-]{3,}\b/gi, '$1[dato omitido]');
}

module.exports = { normalize, redact };
