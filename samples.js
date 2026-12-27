/*
 * samples.js
 * Fictional example payloads used by the "try an example" picker and by
 * the QR image generator. Names, numbers and UENs are made up.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./paynow.js'));
  } else {
    root.PayNowSamples = factory(root.PayNowParser);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (parser) {
  'use strict';

  function tlv(id, value) {
    return id + String(value.length).padStart(2, '0') + value;
  }

  function withCrc(payload) {
    const body = payload + '6304';
    return body + parser.crc16CcittFalse(body);
  }

  function payNow(options) {
    let block = tlv('00', 'SG.PAYNOW') +
      tlv('01', options.proxyType) +
      tlv('02', options.proxy) +
      tlv('03', options.editable);
    let payload = tlv('00', '01') +
      tlv('01', options.amount ? '12' : '11') +
      tlv('26', block) +
      tlv('52', '0000') +
      tlv('53', '702');
    if (options.amount) payload += tlv('54', options.amount);
    payload += tlv('58', 'SG') +
      tlv('59', options.name || 'NA') +
      tlv('60', 'Singapore');
    if (options.reference) payload += tlv('62', tlv('01', options.reference));
    return withCrc(payload);
  }

  return {
    kopi: payNow({
      proxyType: '2',
      proxy: '202312345K',
      editable: '0',
      amount: '12.50',
      name: 'KOPI CORNER PTE LTD',
      reference: 'INV-1042'
    }),
    friend: payNow({
      proxyType: '0',
      proxy: '+6591234567',
      editable: '1',
      name: 'TAN WEI MING',
      reference: 'DINNER'
    }),
    urgent: payNow({
      proxyType: '0',
      proxy: '+6581234567',
      editable: '0',
      amount: '480.00',
      name: 'ALVIN TAN',
      reference: 'PAY NOW OR ACCOUNT CLOSED'
    }),
    link: 'https://paynow-sg.example/verify-account'
  };
});
