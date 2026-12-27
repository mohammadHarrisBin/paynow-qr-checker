'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze, crc16CcittFalse, parseTlv } = require('../paynow.js');

const NOW = new Date('2026-12-27T01:00:00Z'); // 9:00 am in Singapore

function tlv(id, value) {
  return id + String(value.length).padStart(2, '0') + value;
}

function withCrc(payload) {
  const body = payload + '6304';
  return body + crc16CcittFalse(body);
}

function buildPayNow(overrides = {}) {
  const o = Object.assign({
    scheme: 'SG.PAYNOW',
    proxyType: '0',
    proxy: '+6591234567',
    expiry: null,
    name: 'TAN WEI MING',
    amount: null,
    currency: '702',
    country: 'SG',
    reference: null,
    city: 'Singapore',
    editable: overrides.amount !== null && overrides.amount !== undefined && overrides.amount !== '' ? '0' : '1',
    includeCrc: true,
    extraRoot: ''
  }, overrides);

  let block = tlv('00', o.scheme);
  if (o.proxyType !== null) block += tlv('01', o.proxyType);
  if (o.proxy !== null) block += tlv('02', o.proxy);
  if (o.editable !== null) block += tlv('03', o.editable);
  if (o.expiry !== null) block += tlv('04', o.expiry);

  let payload = tlv('00', '01') + tlv('01', o.amount !== null ? '12' : '11') + tlv('26', block) + tlv('52', '0000');
  if (o.currency !== null) payload += tlv('53', o.currency);
  if (o.amount !== null) payload += tlv('54', o.amount);
  if (o.country !== null) payload += tlv('58', o.country);
  if (o.name !== null) payload += tlv('59', o.name);
  if (o.city !== null) payload += tlv('60', o.city);
  if (o.reference !== null) payload += tlv('62', tlv('01', o.reference));
  payload += o.extraRoot;

  return o.includeCrc ? withCrc(payload) : payload;
}

function run(payload, now = NOW) {
  return analyze(payload, { now });
}

function ids(result, severity) {
  return result.flags.filter((flag) => !severity || flag.severity === severity).map((flag) => flag.id);
}

function has(result, id) {
  return result.flags.some((flag) => flag.id === id);
}

test('CRC-16/CCITT-FALSE matches the standard check value', () => {
  assert.equal(crc16CcittFalse('123456789'), '29B1');
});

test('TLV parser reads fields in order and rejects bad input', () => {
  const parsed = parseTlv('0002010102115802SG');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.fields, [
    { id: '00', value: '01' },
    { id: '01', value: '11' },
    { id: '58', value: 'SG' }
  ]);

  assert.equal(parseTlv('0002010102').ok, false, 'field shorter than its length');
  assert.equal(parseTlv('0002010102115802S').ok, false, 'truncated value');
  assert.equal(parseTlv('0002010002SG').ok, false, 'duplicate field id');
  assert.equal(parseTlv('XX0201').ok, false, 'non-numeric field id');
});

test('mobile PayNow with an open amount has no red flags', () => {
  const result = run(buildPayNow());

  assert.equal(result.kind, 'paynow');
  assert.equal(result.level, 'clear');
  assert.equal(result.stop, false);
  assert.equal(result.paynow.proxyType, 'mobile');
  assert.equal(result.paynow.proxyTypeLabel, 'Mobile number');
  assert.equal(result.paynow.proxyDisplay, '+65 9123 4567');
  assert.equal(result.paynow.name, 'TAN WEI MING');
  assert.equal(result.paynow.amount, null);
  assert.equal(result.paynow.currencyCode, 'SGD');
  assert.equal(result.paynow.reference, null);
  assert.equal(result.crc.valid, true);
  assert.equal(ids(result, 'high').length, 0);
  assert.equal(ids(result, 'caution').length, 0);
  assert.deepEqual(ids(result, 'note'), ['name-is-not-a-check']);

  assert.equal(result.headline, 'No clear red flags found in this code');
  assert.match(result.summary, /does not verify the payee/);
  assert.match(result.next, /bank app/);

  const labels = result.details.map((row) => row.label);
  assert.deepEqual(labels, ['Code type', 'Proxy type', 'Payee ID', 'Name in code', 'Amount', 'Currency', 'Reference']);
  assert.equal(result.details.find((row) => row.label === 'Amount').value, 'Not fixed. You enter the amount.');
  assert.equal(result.details.find((row) => row.label === 'Currency').value, 'SGD (Singapore dollars)');
  assert.equal(result.details.find((row) => row.label === 'Reference').value, 'None');
});

test('UEN PayNow with a fixed amount and a reference is a caution, not a stop', () => {
  const result = run(buildPayNow({
    proxyType: '2',
    proxy: '202312345K',
    name: 'KOPI CORNER PTE LTD',
    amount: '12.50',
    reference: 'INV-1042'
  }));

  assert.equal(result.kind, 'paynow');
  assert.equal(result.level, 'caution');
  assert.equal(result.stop, false);
  assert.equal(result.paynow.proxyType, 'uen');
  assert.equal(result.paynow.proxyTypeLabel, 'UEN');
  assert.equal(result.paynow.proxyDisplay, '202312345K');
  assert.equal(result.paynow.name, 'KOPI CORNER PTE LTD');
  assert.equal(result.paynow.amount.cents, 1250);
  assert.equal(result.paynow.amount.display, 'S$12.50');
  assert.equal(result.paynow.amount.editable, false);
  assert.equal(result.paynow.reference, 'INV-1042');
  assert.equal(result.crc.valid, true);

  assert.equal(result.primaryFlag.id, 'amount-fixed');
  assert.equal(result.headline, 'This code fixes the amount at S$12.50');
  assert.deepEqual(ids(result, 'high'), []);
  assert.deepEqual(ids(result, 'caution'), ['amount-fixed']);
  assert.equal(result.next, 'Compare this with what you agreed to pay. If it is different, do not pay. Ask for a new QR code.');

  assert.equal(result.details.find((row) => row.label === 'Amount').value, 'S$12.50 (fixed by this code)');
  assert.equal(result.details.find((row) => row.label === 'Reference').value, 'INV-1042');
});

test('amounts are read as cents and shown with two decimals and thousands separators', () => {
  const cases = [
    ['12.5', 'S$12.50', 1250],
    ['0.01', 'S$0.01', 1],
    ['1500', 'S$1,500.00', 150000]
  ];
  for (const [raw, display, cents] of cases) {
    const result = run(buildPayNow({ amount: raw }));
    assert.equal(result.paynow.amount.raw, raw);
    assert.equal(result.paynow.amount.display, display);
    assert.equal(result.paynow.amount.cents, cents);
  }
});

test('a prefilled amount the payer can change is still a caution', () => {
  const result = run(buildPayNow({ amount: '25.00', editable: '1' }));

  assert.equal(result.level, 'caution');
  assert.equal(result.primaryFlag.id, 'amount-prefilled');
  assert.equal(result.headline, 'This code comes with S$25.00 filled in');
  assert.equal(result.paynow.amount.editable, true);
  assert.equal(result.details.find((row) => row.label === 'Amount').value, 'S$25.00 (can be changed)');
  assert.match(result.primaryFlag.detail, /can be changed/);
});

test('VPA PayNow codes are recognised for personal and business VPAs', () => {
  for (const [proxy, type] of [['+6591234567#GRAB', 'personal'], ['UEN202312345K#WISE', 'business']]) {
    const result = run(buildPayNow({ proxyType: '3', proxy }));
    assert.equal(result.kind, 'paynow', type);
    assert.equal(result.level, 'clear', type);
    assert.equal(result.paynow.proxyType, 'vpa', type);
    assert.equal(result.paynow.proxyTypeLabel, 'VPA', type);
    assert.equal(result.paynow.proxyDisplay, proxy, type);
    assert.equal(result.paynow.proxyValid, true, type);
    assert.equal(result.details.find((row) => row.label === 'Proxy type').value, 'VPA', type);
  }
});

test('urgent words in the reference stop the payment and name the matched words', () => {
  const result = run(buildPayNow({ proxyType: '2', proxy: '202312345K', amount: '480.00', reference: 'PAY NOW OR ACCOUNT CLOSED' }));

  assert.equal(result.level, 'high');
  assert.equal(result.stop, true);
  assert.equal(result.primaryFlag.id, 'urgent-reference');
  assert.equal(result.headline, 'The reference uses urgent language');
  assert.equal(result.next, null);
  assert.match(result.primaryFlag.detail, /PAY NOW/);
  assert.match(result.primaryFlag.detail, /PAY NOW OR ACCOUNT CLOSED/);
  assert.match(result.primaryFlag.next, /already know/);
  assert.deepEqual(ids(result, 'high'), ['urgent-reference']);
  // The fixed amount is still listed as a caution below the high-risk sign.
  assert.deepEqual(ids(result, 'caution'), ['amount-fixed']);
});

test('a range of urgent reference wordings is caught', () => {
  const urgent = [
    'PAY NOW',
    'pay immediately',
    'URGENT PAYMENT',
    'FINAL NOTICE',
    'ACT NOW',
    'account will be closed',
    'account closed',
    'Pay within 24 hours',
    'avoid suspension',
    'failure to pay',
    'click here'
  ];
  for (const reference of urgent) {
    const result = run(buildPayNow({ reference }));
    assert.equal(has(result, 'urgent-reference'), true, 'expected a flag for: ' + reference);
    assert.equal(result.level, 'high', 'expected high risk for: ' + reference);
  }
});

test('ordinary references are not marked urgent, including the word PayNow', () => {
  for (const reference of ['INV-1042', 'DINNER', 'PAYNOW', 'RENT JAN 2027', 'Table 5', 'Order 8821']) {
    const result = run(buildPayNow({ reference }));
    assert.equal(has(result, 'urgent-reference'), false, 'should not flag: ' + reference);
    assert.equal(result.level, 'clear', 'should stay clear: ' + reference);
  }
});

test('a web link inside the reference is a high-risk sign', () => {
  const result = run(buildPayNow({ reference: 'https://pay-now.example/claim' }));

  assert.equal(has(result, 'reference-link'), true);
  assert.equal(result.level, 'high');
  assert.equal(has(result, 'urgent-reference'), false);
});

test('mobile numbers must be +65 followed by 8 digits starting with 8 or 9', () => {
  const good = ['+6581234567', '+6591234567', '+6598765432'];
  for (const proxy of good) {
    const result = run(buildPayNow({ proxy: proxy }));
    assert.equal(result.paynow.proxyValid, true, proxy);
    assert.equal(result.level, 'clear', proxy);
  }

  const bad = ['+6561234567', '+659123456', '+65912345678', '91234567', '+8613812345678', '+659123456X'];
  for (const proxy of bad) {
    const result = run(buildPayNow({ proxy: proxy }));
    assert.equal(result.paynow.proxyValid, false, proxy);
    assert.equal(has(result, 'mobile-invalid'), true, proxy);
    assert.equal(result.level, 'high', proxy);
    assert.match(result.primaryFlag.title, /not a valid Singapore mobile number/, proxy);
    assert.match(result.primaryFlag.next, /Do not pay/, proxy);
  }
});

test('UENs are checked for a plausible shape', () => {
  const good = ['202312345K', '12345678A', 'T08LL1234A', 't08ll1234a', '202312345K000', 'T08LL1234A000'];
  for (const proxy of good) {
    const result = run(buildPayNow({ proxyType: '2', proxy: proxy }));
    assert.equal(result.paynow.proxyValid, true, proxy);
    assert.equal(result.level, 'clear', proxy);
    assert.equal(result.paynow.proxyDisplay, proxy.toUpperCase(), proxy);
  }

  const bad = ['12345', 'NOT-A-UEN', 'ABCDEFGHIJ', '202312345', '202312345K-EXTRA', '1234567890123456'];
  for (const proxy of bad) {
    const result = run(buildPayNow({ proxyType: '2', proxy: proxy }));
    assert.equal(result.paynow.proxyValid, false, proxy);
    assert.equal(has(result, 'uen-invalid'), true, proxy);
    assert.equal(result.level, 'high', proxy);
    assert.match(result.primaryFlag.title, /valid UEN/, proxy);
    assert.match(result.primaryFlag.detail, /does not confirm the UEN exists/i, proxy);
  }
});

test('VPA shape is checked', () => {
  const good = ['+6591234567#GRAB', '+6591234567#WISE', '+66123456789#WISE', 'UEN202312345K#WISE'];
  for (const proxy of good) {
    const result = run(buildPayNow({ proxyType: '3', proxy: proxy }));
    assert.equal(result.paynow.proxyValid, true, proxy);
    assert.equal(result.level, 'clear', proxy);
  }

  const bad = ['+6591234567', '91234567#GRAB', '+65#GRAB', '202312345K#WISE', 'UEN202312345K', '+6591234567#G'];
  for (const proxy of bad) {
    const result = run(buildPayNow({ proxyType: '3', proxy: proxy }));
    assert.equal(result.paynow.proxyValid, false, proxy);
    assert.equal(has(result, 'vpa-invalid'), true, proxy);
    assert.equal(result.level, 'high', proxy);
  }
});

test('unknown or missing proxy details are flagged', () => {
  const missing = run(buildPayNow({ proxy: null }));
  assert.equal(has(missing, 'payee-missing'), true);
  assert.equal(missing.level, 'high');
  assert.equal(missing.paynow.proxyDisplay, 'Not included');

  const unknownType = run(buildPayNow({ proxyType: '9', proxy: '202312345K' }));
  assert.equal(has(unknownType, 'payee-type-unknown'), true);
  assert.equal(unknownType.level, 'high');
  assert.equal(unknownType.paynow.proxyType, 'unknown');

  const unknownMissing = run(buildPayNow({ proxyType: null, proxy: 'x' }));
  assert.equal(has(unknownMissing, 'payee-type-unknown'), true);
  assert.equal(unknownMissing.level, 'high');
});

test('a changed checksum is high risk, and a missing checksum is high risk', () => {
  const valid = buildPayNow();
  const changed = valid.slice(0, -4) + (valid.endsWith('0000') ? '1111' : '0000');
  const mismatch = run(changed);

  assert.equal(mismatch.kind, 'paynow');
  assert.equal(mismatch.crc.present, true);
  assert.equal(mismatch.crc.valid, false);
  assert.equal(has(mismatch, 'crc-mismatch'), true);
  assert.equal(mismatch.level, 'high');
  assert.equal(mismatch.primaryFlag.id, 'crc-mismatch');
  assert.match(mismatch.primaryFlag.title, /changed or damaged/);

  const missing = run(buildPayNow({ includeCrc: false }));
  assert.equal(missing.crc.present, false);
  assert.equal(has(missing, 'crc-missing'), true);
  assert.equal(missing.level, 'high');
  assert.match(missing.primaryFlag.title, /missing its checksum/);
});

test('date-only expiry is valid through the end of the day in Singapore', () => {
  const payload = buildPayNow({ expiry: '20261227' });

  const beforeMidnight = run(payload, new Date('2026-12-27T15:59:59Z')); // 11:59:59 pm SGT
  assert.equal(beforeMidnight.paynow.expired, false);
  assert.equal(has(beforeMidnight, 'expired'), false);
  assert.equal(beforeMidnight.level, 'clear');
  assert.equal(beforeMidnight.details.find((row) => row.label === 'Expires').value, '27 Dec 2026');

  const afterMidnight = run(payload, new Date('2026-12-27T16:00:00Z')); // 12:00 am SGT next day
  assert.equal(afterMidnight.paynow.expired, true);
  assert.equal(has(afterMidnight, 'expired'), true);
  assert.equal(afterMidnight.level, 'caution');
  assert.equal(afterMidnight.primaryFlag.id, 'expired');
  assert.match(afterMidnight.details.find((row) => row.label === 'Expires').value, /\(expired\)$/);
  assert.match(afterMidnight.primaryFlag.next, /Do not use an expired code/);
});

test('timestamp expiry is read as Singapore time', () => {
  const payload = buildPayNow({ expiry: '20261231235959' });

  const before = run(payload, new Date('2026-12-31T15:59:58Z')); // 11:59:58 pm SGT
  assert.equal(before.paynow.expired, false);
  assert.equal(before.details.find((row) => row.label === 'Expires').value, '31 Dec 2026, 11:59 pm');

  const after = run(payload, new Date('2026-12-31T16:00:00Z')); // 12:00 am SGT next day
  assert.equal(after.paynow.expired, true);
  assert.equal(has(after, 'expired'), true);

  const expired = run(payload, new Date('2027-01-01T00:00:00Z'));
  assert.equal(expired.paynow.expired, true);
});

test('an expiry date that cannot be read is a caution, not a crash', () => {
  for (const expiry of ['20260231', '20261301', '20261227240000', 'tomorrow']) {
    const result = run(buildPayNow({ expiry }));
    assert.equal(result.kind, 'paynow', expiry);
    assert.equal(has(result, 'expiry-unreadable'), true, expiry);
    assert.equal(result.level, 'caution', expiry);
    assert.match(result.details.find((row) => row.label === 'Expires').value, /not a valid date/, expiry);
  }
});

test('missing or placeholder payee names are shown as not included', () => {
  for (const name of [null, '', 'NA', 'N/A']) {
    const result = run(buildPayNow({ name }));
    assert.equal(result.paynow.name, null, String(name));
    assert.equal(has(result, 'name-missing'), true, String(name));
    assert.equal(result.level, 'clear', String(name));
    assert.equal(result.details.find((row) => row.label === 'Name in code').value, 'Not included in this code');
    assert.match(result.next, /bank app/);
  }
});

test('the name in the code is always described as unverified', () => {
  const result = run(buildPayNow({ name: 'KOPI CORNER PTE LTD' }));
  const note = result.flags.find((flag) => flag.id === 'name-is-not-a-check');
  assert.ok(note);
  assert.equal(note.severity, 'note');
  assert.match(note.detail, /Anyone can put a name there/);
  assert.match(note.detail, /bank app/);
  assert.match(note.next, /registered name/);
  assert.equal(result.level, 'clear');
});

test('a currency other than SGD is high risk and amounts are not shown with S$', () => {
  const result = run(buildPayNow({ amount: '12.50', currency: '840' }));
  assert.equal(result.level, 'high');
  assert.equal(has(result, 'currency-not-sgd'), true);
  assert.equal(result.paynow.currencyCode, null);
  assert.equal(result.paynow.amount.display, '12.50');
  assert.doesNotMatch(result.headline, /S\$/);
  assert.match(result.details.find((row) => row.label === 'Currency').value, /840/);
});

test('a missing currency is a caution', () => {
  const result = run(buildPayNow({ currency: null }));
  assert.equal(result.level, 'caution');
  assert.equal(result.primaryFlag.id, 'currency-missing');
  assert.equal(result.details.find((row) => row.label === 'Currency').value, 'Not stated in this code');
});

test('a country other than SG is high risk', () => {
  const result = run(buildPayNow({ country: 'US' }));
  assert.equal(result.level, 'high');
  assert.equal(has(result, 'country-not-sg'), true);
});

test('amounts that are not positive numbers with at most two decimals are high risk', () => {
  for (const amount of ['0', '0.00', '-5', '12.345', 'abc', '', '1,000']) {
    const result = run(buildPayNow({ amount }));
    assert.equal(has(result, 'amount-invalid'), true, JSON.stringify(amount));
    assert.equal(result.level, 'high', JSON.stringify(amount));
    assert.equal(result.primaryFlag.id, 'amount-invalid', JSON.stringify(amount));
    assert.equal(result.details.find((row) => row.label === 'Amount').value, 'Could not be read', JSON.stringify(amount));
  }
});

test('a fixed-amount setting with no amount is high risk', () => {
  const result = run(buildPayNow({ editable: '0', amount: null }));
  assert.equal(has(result, 'amount-missing'), true);
  assert.equal(result.level, 'high');
  assert.match(result.primaryFlag.title, /says the amount is fixed but does not show it/);
});

test('an unclear amount setting is a caution', () => {
  const result = run(buildPayNow({ amount: '5.00', editable: '2' }));
  assert.equal(has(result, 'amount-setting-unclear'), true);
  assert.equal(has(result, 'amount-fixed'), true);
  assert.equal(result.level, 'caution');
});

test('a plain web link is high risk and is not treated as PayNow', () => {
  for (const text of ['https://paynow-sg.example/verify-account', 'http://example.com/pay?id=1', 'www.example.com/pay']) {
    const result = run(text);
    assert.equal(result.kind, 'url', text);
    assert.equal(result.level, 'high', text);
    assert.equal(result.stop, true, text);
    assert.equal(result.primaryFlag.id, 'web-link', text);
    assert.equal(result.headline, 'This is a web link, not a PayNow QR code', text);
    assert.equal(result.paynow, null, text);
    assert.equal(result.details.find((row) => row.label === 'Code type').value, 'Web link (not PayNow)', text);
    assert.match(result.primaryFlag.next, /Do not open the link/, text);
  }

  const host = run('https://paynow-sg.example/verify-account').details.find((row) => row.label === 'Web address').value;
  assert.equal(host, 'paynow-sg.example');
});

test('an SGQR or payment QR without PayNow is high risk and lists the schemes it found', () => {
  const netsOnly = withCrc(
    tlv('00', '01') + tlv('01', '11') +
    tlv('26', tlv('00', 'SG.COM.NETS') + tlv('01', 'NETS')) +
    tlv('53', '702') + tlv('58', 'SG')
  );
  const result = run(netsOnly);
  assert.equal(result.kind, 'other-payment');
  assert.equal(result.level, 'high');
  assert.equal(result.primaryFlag.id, 'not-paynow');
  assert.equal(result.headline, 'This is not a PayNow code');
  assert.match(result.primaryFlag.detail, /SG\.COM\.NETS/);
  assert.equal(result.details.find((row) => row.label === 'Payment schemes').value, 'SG.COM.NETS');
  assert.equal(result.paynow, null);

  const sgqr = withCrc(
    tlv('00', '01') + tlv('01', '11') +
    tlv('26', tlv('00', 'SG.COM.NETS') + tlv('01', 'NETS')) +
    tlv('51', tlv('00', 'SG.SGQR') + tlv('01', 'SGQR123')) +
    tlv('53', '702') + tlv('58', 'SG')
  );
  const sgqrResult = run(sgqr);
  assert.equal(sgqrResult.kind, 'other-payment');
  assert.equal(sgqrResult.level, 'high');
  assert.equal(sgqrResult.primaryFlag.title, 'This is not a PayNow code');
  assert.equal(sgqrResult.details.find((row) => row.label === 'Code type').value, 'SGQR (no PayNow block)');

  const sgqrOnly = withCrc(tlv('00', '01') + tlv('51', tlv('00', 'SG.SGQR') + tlv('01', 'SGQR123') + tlv('53', '702')));
  const sgqrOnlyResult = run(sgqrOnly);
  assert.equal(sgqrOnlyResult.primaryFlag.title, 'This SGQR code does not include PayNow');
  assert.equal(sgqrOnlyResult.level, 'high');
});

test('PayNow inside an SGQR wrapper is recognised and labelled', () => {
  const wrapped = buildPayNow({ extraRoot: tlv('51', tlv('00', 'SG.SGQR') + tlv('01', 'SGQR123')) });
  const result = run(wrapped);
  assert.equal(result.kind, 'paynow');
  assert.equal(result.paynow.isSgqr, true);
  assert.equal(result.level, 'clear');
  assert.equal(result.details.find((row) => row.label === 'Code type').value, 'SGQR code with PayNow inside');
});

test('text that is not a payment code is high risk and never guessed at', () => {
  const text = run('hello, please pay me');
  assert.equal(text.kind, 'not-paynow');
  assert.equal(text.level, 'high');
  assert.equal(text.stop, true);
  assert.equal(text.primaryFlag.id, 'not-paynow-text');
  assert.equal(text.headline, 'This is not a PayNow code');
  assert.match(text.primaryFlag.next, /ask for their PayNow QR code/);

  const damaged = run('0002010102115802S');
  assert.equal(damaged.kind, 'not-paynow');
  assert.equal(damaged.level, 'high');
  assert.equal(damaged.primaryFlag.id, 'damaged-payment');
  assert.match(damaged.primaryFlag.title, /damaged or incomplete/);
});

test('a damaged PayNow code is reported as damaged, not as a valid payment', () => {
  const truncated = buildPayNow({ includeCrc: false }).slice(0, 60);
  const result = run(truncated);
  assert.equal(result.kind, 'paynow-damaged');
  assert.equal(result.level, 'high');
  assert.equal(result.stop, true);
  assert.equal(result.primaryFlag.id, 'damaged-paynow');
  assert.equal(result.details[0].value, 'PayNow QR (damaged or incomplete)');
  assert.equal(result.paynow, null);

  const badNested = withCrc(
    tlv('00', '01') + tlv('01', '11') + tlv('26', '0009SG.PAYNOW0101') + tlv('53', '702') + tlv('58', 'SG')
  );
  const nestedResult = run(badNested);
  assert.equal(nestedResult.kind, 'paynow-damaged');
  assert.equal(nestedResult.primaryFlag.id, 'damaged-paynow');
  assert.equal(nestedResult.level, 'high');
});

test('empty input returns an empty result with a plain error', () => {
  for (const input of ['', '   ', '\n\t', null, undefined, 123]) {
    const result = analyze(input);
    assert.equal(result.kind, 'empty', String(input));
    assert.equal(result.level, 'empty', String(input));
    assert.equal(result.error, 'Paste a PayNow QR text first.', String(input));
    assert.deepEqual(result.flags, [], String(input));
  }
});

test('line breaks from a wrapped copy do not break a valid code', () => {
  const payload = buildPayNow({ reference: 'INV-1042' });
  const wrapped = payload.slice(0, 40) + '\n' + payload.slice(40, 120) + '\r\n' + payload.slice(120);
  const result = run(wrapped);
  assert.equal(result.kind, 'paynow');
  assert.equal(result.crc.valid, true);
  assert.equal(result.paynow.reference, 'INV-1042');
});

test('very long text is rejected as not a PayNow code', () => {
  const result = run('A'.repeat(5000));
  assert.equal(result.kind, 'not-paynow');
  assert.equal(result.level, 'high');
  assert.equal(result.primaryFlag.id, 'text-too-long');
});

test('a published sample PayNow payload parses and its checksum matches', () => {
  // Source: https://link2qr.com/paynow-qr-code (example output for 9123 4567, S$12.50, INV-001).
  const sample = '00020101021226380009SG.PAYNOW010100211+659123456703010520400005303702540512.505802SG5902NA6009Singapore62110107INV-0016304CA65';
  assert.equal(crc16CcittFalse(sample.slice(0, -4)), 'CA65');

  const result = run(sample, new Date('2026-12-27T01:00:00Z'));
  assert.equal(result.kind, 'paynow');
  assert.equal(result.crc.valid, true);
  assert.equal(result.paynow.proxyType, 'mobile');
  assert.equal(result.paynow.proxyDisplay, '+65 9123 4567');
  assert.equal(result.paynow.name, null);
  assert.equal(result.paynow.amount.cents, 1250);
  assert.equal(result.paynow.amount.display, 'S$12.50');
  assert.equal(result.paynow.amount.editable, false);
  assert.equal(result.paynow.reference, 'INV-001');
  assert.equal(result.paynow.expiry, null);
  assert.equal(result.level, 'caution');
  assert.equal(result.headline, 'This code fixes the amount at S$12.50');
  assert.deepEqual(ids(result, 'high'), []);
  assert.deepEqual(ids(result, 'caution'), ['amount-fixed']);
  assert.deepEqual(ids(result, 'note'), ['name-missing']);
});
