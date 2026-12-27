'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze } = require('../paynow.js');
const samples = require('../samples.js');

const NOW = new Date('2026-12-27T01:00:00Z');

test('the built-in examples give the results the page describes', () => {
  const kopi = analyze(samples.kopi, { now: NOW });
  assert.equal(kopi.kind, 'paynow');
  assert.equal(kopi.level, 'caution');
  assert.equal(kopi.primaryFlag.id, 'amount-fixed');
  assert.equal(kopi.paynow.amount.display, 'S$12.50');
  assert.equal(kopi.paynow.reference, 'INV-1042');

  const friend = analyze(samples.friend, { now: NOW });
  assert.equal(friend.kind, 'paynow');
  assert.equal(friend.level, 'clear');

  const urgent = analyze(samples.urgent, { now: NOW });
  assert.equal(urgent.kind, 'paynow');
  assert.equal(urgent.level, 'high');
  assert.equal(urgent.primaryFlag.id, 'urgent-reference');
  assert.equal(urgent.paynow.reference, 'PAY NOW OR ACCOUNT CLOSED');

  const link = analyze(samples.link, { now: NOW });
  assert.equal(link.kind, 'url');
  assert.equal(link.level, 'high');
  assert.equal(link.primaryFlag.id, 'web-link');
});
