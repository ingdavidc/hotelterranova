import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Cloudflare Pages sirve el sitio y el panel con public/_headers; deben protegerse igual que en el servidor local.
const file = readFileSync(new URL('../../public/_headers', import.meta.url), 'utf8');
const rules = Object.fromEntries(file.split(/\r?\n/)
  .filter(line => /^\s+[\w-]+:/.test(line))
  .map(line => { const i = line.indexOf(':'); return [line.slice(0, i).trim(), line.slice(i + 1).trim()]; }));

test('Pages: el sitio y el panel no se pueden incrustar y limitan sus orígenes', () => {
  assert.match(file, /^\/\*$/m);
  assert.equal(rules['X-Frame-Options'], 'DENY');
  assert.equal(rules['X-Content-Type-Options'], 'nosniff');
  assert.equal(rules['Referrer-Policy'], 'same-origin');
  const csp = rules['Content-Security-Policy'];
  for (const directive of ["default-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'",
    "script-src 'self' https://challenges.cloudflare.com", 'frame-src https://challenges.cloudflare.com']) {
    assert.ok(csp.includes(directive), directive);
  }
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-(inline|eval)'/);
});
