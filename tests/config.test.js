'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validSiteUrl } = require('../src/config');

test('HOTEL_SITE_URL: https público o http solo hacia este equipo', () => {
  assert.equal(validSiteUrl('https://hotelterranova.pages.dev'), true);
  assert.equal(validSiteUrl('http://localhost:8788'), true);
  assert.equal(validSiteUrl('http://127.0.0.1:8788/'), true);
  assert.equal(validSiteUrl('http://hotelterranova.pages.dev'), false);
  assert.equal(validSiteUrl('http://localhost.evil.com'), false);
  assert.equal(validSiteUrl('https://hotelterranova.pages.dev/api'), false);
});
