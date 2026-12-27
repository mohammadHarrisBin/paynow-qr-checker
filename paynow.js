/*
 * paynow.js
 * Reads PayNow and SGQR payment QR text and explains what it says.
 *
 * This is a format and red-flag checker. It does not look up PayNow
 * registrations, verify a payee, or decide whether a payment is safe.
 * No network access. MIT licence.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PayNowParser = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PAYNOW_SCHEME = 'SG.PAYNOW';
  const MAX_TEXT_LENGTH = 4096;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const CURRENCIES = {
    '702': { code: 'SGD', name: 'Singapore dollars' }
  };
  const URGENT_RE = /\b(?:pay\s+now|pay\s+immediately|pay\s+today|pay\s+within|act\s+now|urgent|asap|immediately|last\s+chance|final\s+(?:notice|warning)|account\s+(?:will\s+be\s+|is\s+)?(?:closed|suspended|blocked|frozen|terminated)|account\s+clos(?:e|ed|ure)|avoid\s+(?:closure|suspension)|failure\s+to\s+pay|or\s+(?:your\s+)?account|within\s+\d+\s*(?:hours?|minutes?|days?)|expires?\s+today|or\s+else|legal\s+action|court\s+action|suspend(?:ed)?|suspension|terminat(?:e|ed|ion)|verify\s+(?:now|your\s+account)|confirm\s+now|update\s+(?:now|your\s+payment)|click\s+here|otp|one[-\s]?time\s+password|singpass)\b/i;
  const LINK_RE = /(?:https?:\/\/|www\.)\S+/i;

  /* ------------------------------------------------------------------ */
  /* Basic helpers                                                       */
  /* ------------------------------------------------------------------ */

  function crc16CcittFalse(input) {
    let crc = 0xffff;
    let bytes;
    if (typeof TextEncoder !== 'undefined') {
      bytes = new TextEncoder().encode(input);
    } else {
      bytes = new Uint8Array(input.length);
      for (let i = 0; i < input.length; i++) bytes[i] = input.charCodeAt(i) & 0xff;
    }
    for (let i = 0; i < bytes.length; i++) {
      crc ^= bytes[i] << 8;
      for (let bit = 0; bit < 8; bit++) {
        crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  function parseTlv(text) {
    const fields = [];
    const map = Object.create(null);
    let pos = 0;
    while (pos < text.length) {
      if (pos + 4 > text.length) {
        return { ok: false, fields: fields, map: map, error: 'A field header is incomplete.' };
      }
      const id = text.slice(pos, pos + 2);
      const lengthText = text.slice(pos + 2, pos + 4);
      if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(lengthText)) {
        return { ok: false, fields: fields, map: map, error: 'A field header is not valid.' };
      }
      const length = parseInt(lengthText, 10);
      const start = pos + 4;
      const end = start + length;
      if (end > text.length) {
        return { ok: false, fields: fields, map: map, error: 'A field is shorter than its stated length.' };
      }
      if (Object.prototype.hasOwnProperty.call(map, id)) {
        return { ok: false, fields: fields, map: map, error: 'Field ' + id + ' appears more than once.' };
      }
      const value = text.slice(start, end);
      fields.push({ id: id, value: value });
      map[id] = value;
      pos = end;
    }
    return { ok: true, fields: fields, map: map, error: null };
  }

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function quote(value, maxLength) {
    let text = String(value);
    const limit = maxLength || 64;
    if (text.length > limit) text = text.slice(0, limit - 1) + '…';
    return '"' + text + '"';
  }

  function isWebLink(text) {
    return /^(?:https?:\/\/|www\.)[^\s]+$/i.test(text);
  }

  function webHost(text) {
    const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : 'https://' + text;
    try {
      return new URL(candidate).hostname.replace(/^www\./i, '') || null;
    } catch (error) {
      return null;
    }
  }

  function resolveNow(options) {
    const value = options && options.now;
    if (value instanceof Date && !isNaN(value.getTime())) return value;
    if (typeof value === 'number' || typeof value === 'string') {
      const parsed = new Date(value);
      if (!isNaN(parsed.getTime())) return parsed;
    }
    return new Date();
  }

  function formatSgd(cents) {
    const whole = Math.floor(cents / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const fraction = String(cents % 100).padStart(2, '0');
    return 'S$' + whole + '.' + fraction;
  }

  function daysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  function datePartsAreValid(year, month, day) {
    return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
  }

  function formatSgDate(year, month, day) {
    return day + ' ' + MONTHS[month - 1] + ' ' + year;
  }

  function formatSgDateTime(utcMilliseconds) {
    const sg = new Date(utcMilliseconds + 8 * 60 * 60 * 1000);
    let hour = sg.getUTCHours();
    const minute = pad2(sg.getUTCMinutes());
    const suffix = hour >= 12 ? 'pm' : 'am';
    hour = hour % 12 || 12;
    return formatSgDate(sg.getUTCFullYear(), sg.getUTCMonth() + 1, sg.getUTCDate()) + ', ' + hour + ':' + minute + ' ' + suffix;
  }

  /* ------------------------------------------------------------------ */
  /* Field-level checks                                                  */
  /* ------------------------------------------------------------------ */

  function parseExpiry(raw, now) {
    const text = typeof raw === 'string' ? raw.trim() : '';
    const result = {
      raw: text,
      valid: false,
      hasTime: false,
      expired: false,
      expiresAt: null,
      display: null
    };
    if (!/^\d{8}$/.test(text) && !/^\d{12}$/.test(text) && !/^\d{14}$/.test(text)) {
      return result;
    }

    const year = parseInt(text.slice(0, 4), 10);
    const month = parseInt(text.slice(4, 6), 10);
    const day = parseInt(text.slice(6, 8), 10);
    if (!datePartsAreValid(year, month, day)) return result;

    if (text.length === 8) {
      result.valid = true;
      result.display = formatSgDate(year, month, day);
      // Valid through the end of that day in Singapore (UTC+8).
      result.expiresAt = Date.UTC(year, month - 1, day, 16, 0, 0) - 1;
      result.expired = now.getTime() > result.expiresAt;
      return result;
    }

    const hour = parseInt(text.slice(8, 10), 10);
    const minute = parseInt(text.slice(10, 12), 10);
    const second = text.length === 14 ? parseInt(text.slice(12, 14), 10) : 0;
    if (hour > 23 || minute > 59 || second > 59) return result;

    // PayNow expiry timestamps are read as Singapore time (UTC+8).
    const utc = Date.UTC(year, month - 1, day, hour - 8, minute, second);
    result.valid = true;
    result.hasTime = true;
    result.expiresAt = utc;
    result.display = formatSgDateTime(utc);
    result.expired = now.getTime() > utc;
    return result;
  }

  function inspectProxy(typeRaw, proxyRaw) {
    const type = typeof typeRaw === 'string' ? typeRaw.trim() : '';
    const raw = typeof proxyRaw === 'string' ? proxyRaw.trim() : '';
    const upper = raw.toUpperCase();
    const info = {
      type: 'unknown',
      label: 'Unknown',
      typeRaw: type,
      raw: raw,
      value: raw,
      display: raw || 'Not included',
      valid: false,
      missing: raw.length === 0
    };

    if (type === '0') {
      info.type = 'mobile';
      info.label = 'Mobile number';
      const compact = raw.replace(/\s+/g, '');
      info.value = compact;
      info.valid = /^\+65[89]\d{7}$/.test(compact);
      info.display = info.valid
        ? '+65 ' + compact.slice(3, 7) + ' ' + compact.slice(7)
        : (raw || 'Not included');
      return info;
    }

    if (type === '2') {
      info.type = 'uen';
      info.label = 'UEN';
      info.value = upper;
      info.display = upper || 'Not included';
      // PayNow accepts UENs of 9 or 10 characters, or 12 to 13 with a suffix.
      // This is a shape check only; it does not confirm the UEN exists.
      info.valid = /^[A-Z0-9]+$/.test(upper) &&
        [9, 10, 12, 13].indexOf(upper.length) !== -1 &&
        /[A-Z]/.test(upper) && /\d/.test(upper);
      return info;
    }

    if (type === '3') {
      info.type = 'vpa';
      info.label = 'VPA';
      info.value = upper;
      info.display = upper || 'Not included';
      // Personal VPA: +(country code)(number)#(wallet ID)
      // Business VPA: UEN(uen)#(wallet ID)
      info.valid = /^(?:\+[1-9]\d{7,14}|UEN[A-Z0-9]{9,13})#[A-Z0-9]{2,12}$/.test(upper);
      return info;
    }

    return info;
  }

  function inspectCrc(rootFields, raw) {
    const field = rootFields.find(function (item) { return item.id === '63'; });
    if (!field) {
      return { present: false, valid: false, expected: null, actual: null };
    }
    const last = rootFields[rootFields.length - 1];
    const looksLikeCrc = /^[0-9A-Fa-f]{4}$/.test(field.value);
    if (last.id !== '63' || !looksLikeCrc) {
      return { present: true, valid: false, expected: null, actual: field.value };
    }
    const expected = crc16CcittFalse(raw.slice(0, raw.length - 4));
    return {
      present: true,
      valid: expected === field.value.toUpperCase(),
      expected: expected,
      actual: field.value.toUpperCase()
    };
  }

  function findPayNowBlock(rootMap) {
    for (let number = 26; number <= 51; number++) {
      const id = pad2(number);
      if (rootMap[id] === undefined) continue;
      const nested = parseTlv(rootMap[id]);
      if (nested.ok) {
        if ((nested.map['00'] || '').trim().toUpperCase() === PAYNOW_SCHEME) {
          return { id: id, nested: nested, malformed: false };
        }
      } else if (rootMap[id].toUpperCase().indexOf(PAYNOW_SCHEME) !== -1) {
        return { id: id, nested: nested, malformed: true };
      }
    }
    return null;
  }

  function collectOtherSchemes(rootMap) {
    const schemes = [];
    for (let number = 26; number <= 51; number++) {
      const id = pad2(number);
      if (rootMap[id] === undefined) continue;
      const nested = parseTlv(rootMap[id]);
      if (!nested.ok) continue;
      const scheme = (nested.map['00'] || '').trim().toUpperCase();
      if (!scheme || scheme === PAYNOW_SCHEME || scheme === 'SG.SGQR') continue;
      if (schemes.indexOf(scheme) === -1) schemes.push(scheme);
    }
    return schemes;
  }

  function hasSgqrMarker(rootMap) {
    if (rootMap['51'] === undefined) return false;
    const nested = parseTlv(rootMap['51']);
    return nested.ok && (nested.map['00'] || '').trim().toUpperCase() === 'SG.SGQR';
  }

  /* ------------------------------------------------------------------ */
  /* Result builders                                                     */
  /* ------------------------------------------------------------------ */

  function emptyResult(raw) {
    return {
      kind: 'empty',
      level: 'empty',
      error: 'Paste a PayNow QR text first.',
      headline: '',
      summary: '',
      next: null,
      stop: false,
      primaryFlag: null,
      flags: [],
      details: [],
      paynow: null,
      crc: null,
      raw: typeof raw === 'string' ? raw : ''
    };
  }

  function simpleResult(kind, flag, details, raw) {
    return {
      kind: kind,
      level: 'high',
      error: null,
      headline: flag.title,
      summary: 'We found a high-risk sign. Do not pay this code yet.',
      next: null,
      stop: true,
      primaryFlag: flag,
      flags: [flag],
      details: details,
      paynow: null,
      crc: null,
      raw: raw
    };
  }

  function webLinkResult(raw) {
    const host = webHost(raw);
    const flag = {
      id: 'web-link',
      severity: 'high',
      title: 'This is a web link, not a PayNow QR code',
      detail: host
        ? 'The text is a web address that goes to ' + quote(host) + '. A PayNow QR code starts with 000201 and contains SG.PAYNOW. A web link can open a fake payment page or a fake bank login page.'
        : 'The text is a web address. A PayNow QR code starts with 000201 and contains SG.PAYNOW. A web link can open a fake payment or login page.',
      next: 'Do not open the link or enter your bank details. Open your bank app yourself if you want to pay someone.'
    };
    return simpleResult('url', flag, [
      { label: 'Code type', value: 'Web link (not PayNow)' },
      { label: 'Web address', value: host || 'Could not be read', mono: true }
    ], raw);
  }

  function notPayNowResult(raw, flag, details, kind) {
    return simpleResult(kind || 'not-paynow', flag, details, raw);
  }

  function damagedPayNowResult(raw, flag) {
    return simpleResult('paynow-damaged', flag, [
      { label: 'Code type', value: 'PayNow QR (damaged or incomplete)' }
    ], raw);
  }

  /* ------------------------------------------------------------------ */
  /* PayNow analysis                                                     */
  /* ------------------------------------------------------------------ */

  function analyzePayNow(payNowBlock, root, raw, now) {
    const high = [];
    const caution = [];
    const note = [];
    function add(bucket, id, title, detail, next) {
      bucket.push({ id: id, severity: bucket === high ? 'high' : bucket === caution ? 'caution' : 'note', title: title, detail: detail, next: next });
    }

    const block = payNowBlock.nested.map;
    const rootMap = root.map;

    // Payee identity.
    const proxy = inspectProxy(block['01'], block['02']);
    const rawName = (rootMap['59'] || '').trim();
    const payeeName = rawName && !/^(?:na|n\/a|none|null)$/i.test(rawName) ? rawName : null;

    // Amount settings.
    let editable = null;
    let editableInvalid = false;
    if (block['03'] === '0') editable = false;
    else if (block['03'] === '1') editable = true;
    else if (block['03'] !== undefined) editableInvalid = true;

    // Currency.
    const currencyRaw = rootMap['53'] !== undefined ? (rootMap['53'].trim() || null) : null;
    const currencyInfo = currencyRaw ? CURRENCIES[currencyRaw] || null : null;
    const isSgd = currencyRaw === '702';

    // Amount.
    const amountFieldPresent = rootMap['54'] !== undefined;
    const amountRaw = amountFieldPresent ? rootMap['54'].trim() : null;
    let amount = null;
    let amountInvalid = false;
    if (amountFieldPresent) {
      if (/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(amountRaw)) {
        const pieces = amountRaw.split('.');
        const cents = parseInt(pieces[0], 10) * 100 + parseInt(((pieces[1] || '') + '00').slice(0, 2), 10);
        if (cents > 0) {
          amount = {
            raw: amountRaw,
            cents: cents,
            display: isSgd ? formatSgd(cents) : amountRaw,
            editable: editable
          };
        } else {
          amountInvalid = true;
        }
      } else {
        amountInvalid = true;
      }
    }

    // Reference (field 62, sub-field 01).
    let reference = null;
    let referenceUnreadable = false;
    if (rootMap['62'] !== undefined && rootMap['62'].length > 0) {
      const extra = parseTlv(rootMap['62']);
      if (extra.ok) {
        const value = (extra.map['01'] || '').trim();
        if (value && !/^(?:na|n\/a|none|null)$/i.test(value)) reference = value;
      } else {
        referenceUnreadable = true;
      }
    }

    // Expiry (PayNow block field 04).
    const expiryRaw = block['04'] !== undefined ? block['04'].trim() : '';
    const expiry = expiryRaw ? parseExpiry(expiryRaw, now) : null;

    // Checksum.
    const crc = inspectCrc(root.fields, raw);

    // ---- High-risk signs, most important first ----

    if (reference) {
      const urgentMatch = reference.match(URGENT_RE);
      if (urgentMatch) {
        add(high, 'urgent-reference', 'The reference uses urgent language',
          'The payment reference says ' + quote(reference) + '. Words like ' + quote(urgentMatch[0]) + ' are used to rush you into paying. A real bill or request should not stop you from checking.',
          'Slow down. Check the request with the person or business on a phone number or website you already know. Do not use contact details from the message.');
      }
      if (LINK_RE.test(reference)) {
        add(high, 'reference-link', 'The reference contains a web link',
          'The payment reference ' + quote(reference) + ' includes a link. A PayNow reference should be a short note or invoice number, not a web address.',
          'Do not open the link. Check the request with the person or business through a channel you already trust.');
      }
    }

    if (proxy.missing) {
      add(high, 'payee-missing', 'This PayNow code has no payee address',
        'The code is marked as PayNow, but the mobile number, UEN or VPA field is empty.',
        'Do not pay with this code. Ask the person or shop for a new QR code.');
    } else if (proxy.type === 'unknown') {
      add(high, 'payee-type-unknown', 'This PayNow code uses an unknown payee ID type',
        'The code labels the payee with type ' + quote(proxy.typeRaw || 'empty') + '. This checker recognises mobile numbers (0), UENs (2) and VPAs (3).',
        'Do not pay with this code. Ask the person or shop for a new QR code.');
    } else if (!proxy.valid) {
      if (proxy.type === 'mobile') {
        add(high, 'mobile-invalid', 'This is not a valid Singapore mobile number',
          'A PayNow mobile number must start with +65, then 8 digits starting with 8 or 9. This code has ' + quote(proxy.raw || 'an empty value') + '.',
          'Do not pay with this code. Ask the person or shop for a PayNow QR that uses a Singapore mobile number.');
      } else if (proxy.type === 'uen') {
        add(high, 'uen-invalid', 'This does not look like a valid UEN',
          'A UEN is 9 or 10 letters and digits, or 12 to 13 with a suffix. This code has ' + quote(proxy.raw || 'an empty value') + '. This is a shape check only; it does not confirm the UEN exists.',
          'Do not pay with this code. Ask the person or shop for a new QR, and check the UEN on their official invoice or website.');
      } else {
        add(high, 'vpa-invalid', 'This does not look like a valid PayNow VPA',
          'A PayNow VPA looks like +6591234567#GRAB or UEN201912345K#WISE. This code has ' + quote(proxy.raw || 'an empty value') + '.',
          'Do not pay with this code. Ask the person or shop to send their PayNow VPA again through a channel you trust.');
      }
    }

    if (!crc.present) {
      add(high, 'crc-missing', 'This PayNow code is missing its checksum',
        'A complete PayNow code ends with a 4-character checksum. This one does not, so the text may be incomplete or may not be a real PayNow code.',
        'Do not pay with this code. Ask the person or shop to show you their QR code again, then check the new one.');
    } else if (!crc.valid) {
      add(high, 'crc-mismatch', 'This code may have been changed or damaged',
        'The checksum at the end does not match the rest of the code. A bank app may reject it, or someone may have edited the payment details after the code was made.',
        'Do not pay with this code. Ask the person or shop to show you their QR code again, then check the new one.');
    }

    if (rootMap['58'] !== undefined && rootMap['58'].trim().toUpperCase() !== 'SG') {
      add(high, 'country-not-sg', 'This code is not marked for Singapore',
        'The country field says ' + quote(rootMap['58'].trim() || 'empty') + '. PayNow codes are marked SG.',
        'Do not pay with this code unless you expected to pay someone outside Singapore. Check the request first.');
    }

    if (currencyRaw !== null && !isSgd) {
      add(high, 'currency-not-sgd', 'This code uses a currency other than Singapore dollars',
        'The currency field says ' + quote(currencyRaw) + (currencyInfo ? ' (' + currencyInfo.code + ')' : '') + '. PayNow uses SGD (currency code 702).',
        'Do not pay with this code unless you expected a different currency. Check the request with the person or shop first.');
    }

    if (amountInvalid) {
      add(high, 'amount-invalid', 'The amount in this code cannot be read',
        'The amount field contains ' + quote(amountRaw === '' ? 'an empty value' : amountRaw) + '. A PayNow amount must be a positive number with at most two decimal places.',
        'Do not pay with this code. Ask the person or shop for a new QR code.');
    }

    if (editable === false && !amount && !amountInvalid) {
      add(high, 'amount-missing', 'This code says the amount is fixed but does not show it',
        'The code says the payer cannot change the amount, but there is no amount in the code. Your bank app may reject it or ask for an amount.',
        'Do not pay with this code. Ask the person or shop for a new QR code.');
    }

    // ---- Caution signs ----

    if (amount && editable !== true) {
      const fixed = editable === false;
      add(caution, 'amount-fixed',
        fixed ? 'This code fixes the amount at ' + amount.display : 'This code includes an amount of ' + amount.display,
        fixed
          ? 'The code says the payer cannot change this amount. Pay it only if you agreed to this exact amount.'
          : 'The code does not clearly say whether the amount can be changed. Pay it only if you agreed to this exact amount.',
        'Compare this with what you agreed to pay. If it is different, do not pay. Ask for a new QR code.');
    } else if (amount && editable === true) {
      add(caution, 'amount-prefilled', 'This code comes with ' + amount.display + ' filled in',
        'The code says the amount can be changed before you pay. Check that this is the amount you agreed to.',
        'Check the amount in your bank app before you confirm. If it is wrong, change it or ask for a new QR code.');
    }

    if (expiry) {
      if (!expiry.valid) {
        add(caution, 'expiry-unreadable', 'The expiry date in this code cannot be read',
          'The expiry field contains ' + quote(expiry.raw) + ', which is not a date this checker can read.',
          'Check the expiry in your bank app, or ask for a fresh QR code.');
      } else if (expiry.expired) {
        add(caution, 'expired', 'This QR code has expired',
          'This code was set to expire on ' + expiry.display + '. An old code should not be used for a new payment.',
          'Do not use an expired code. Ask the person or shop for a new QR code through a channel you trust.');
      }
    }

    if (editableInvalid) {
      add(caution, 'amount-setting-unclear', 'The code does not clearly say if the amount can be changed',
        'The amount setting in the code is ' + quote(block['03'] === '' ? 'empty' : block['03']) + '. PayNow uses 0 for a fixed amount and 1 for an amount the payer can change.',
        'Check the amount carefully in your bank app before you confirm.');
    }

    if (currencyRaw === null) {
      add(caution, 'currency-missing', 'The currency is not stated in this code',
        'PayNow codes normally state SGD (currency code 702). This code does not.',
        'Check that your bank app shows Singapore dollars (SGD) before you confirm.');
    }

    if (referenceUnreadable) {
      add(caution, 'reference-unreadable', 'The extra data in this code cannot be read',
        'The payment reference section is damaged or incomplete, so this checker cannot show the reference.',
        'Ask the person or shop for a new QR code if you need the reference to match your bill.');
    }

    // ---- Calm notes (do not raise the risk level) ----

    if (payeeName) {
      add(note, 'name-is-not-a-check', 'The name in a QR code is not a check',
        quote(payeeName) + ' is typed by whoever made the code. Anyone can put a name there. Your bank app is the place that looks up the registered PayNow name.',
        'Scan the code with your bank app and check that the registered name matches the person or shop you mean to pay.');
    } else {
      add(note, 'name-missing', 'No payee name is written in this code',
        'Some PayNow codes do not include a name. That is normal. Your bank app should still show the registered PayNow name before you confirm.',
        'Scan the code with your bank app and check the registered name before you pay.');
    }

    const flags = high.concat(caution, note);
    const primaryFlag = flags[0];
    const level = high.length ? 'high' : caution.length ? 'caution' : 'clear';
    const isSgqr = hasSgqrMarker(rootMap);

    // ---- Plain-language summary ----

    let headline;
    let summary;
    let next;
    if (level === 'high') {
      headline = primaryFlag.title;
      summary = 'We found a high-risk sign in this code. Do not pay it yet.';
      next = null;
    } else if (level === 'caution') {
      headline = primaryFlag.title;
      summary = 'There is something to check before you pay.';
      next = primaryFlag.next;
    } else {
      headline = 'No clear red flags found in this code';
      summary = 'This code passed the format checks here. That does not verify the payee or guarantee a safe payment.';
      next = primaryFlag.next;
    }

    // ---- What the code says ----

    const details = [];
    details.push({ label: 'Code type', value: isSgqr ? 'SGQR code with PayNow inside' : 'PayNow QR' });
    details.push({ label: 'Proxy type', value: proxy.label });
    details.push({ label: 'Payee ID', value: proxy.display, mono: true });
    details.push({ label: 'Name in code', value: payeeName || 'Not included in this code' });

    let amountText;
    if (amountInvalid) {
      amountText = 'Could not be read';
    } else if (!amount) {
      amountText = 'Not fixed. You enter the amount.';
    } else if (editable === false) {
      amountText = amount.display + ' (fixed by this code)';
    } else if (editable === true) {
      amountText = amount.display + ' (can be changed)';
    } else {
      amountText = amount.display + ' (amount included in this code)';
    }
    details.push({ label: 'Amount', value: amountText });

    let currencyText;
    if (currencyRaw === null) currencyText = 'Not stated in this code';
    else if (currencyInfo) currencyText = currencyInfo.code + ' (' + currencyInfo.name + ')';
    else currencyText = 'Currency code ' + currencyRaw + ' (not SGD)';
    details.push({ label: 'Currency', value: currencyText });

    let referenceText;
    if (reference) referenceText = reference;
    else if (referenceUnreadable) referenceText = 'Could not be read';
    else referenceText = 'None';
    details.push({ label: 'Reference', value: referenceText });

    if (expiry) {
      let expiryText;
      if (!expiry.valid) expiryText = expiry.raw + ' (not a valid date)';
      else expiryText = expiry.display + (expiry.expired ? ' (expired)' : '');
      details.push({ label: 'Expires', value: expiryText });
    }

    return {
      kind: 'paynow',
      level: level,
      error: null,
      headline: headline,
      summary: summary,
      next: next,
      stop: level === 'high',
      primaryFlag: primaryFlag,
      flags: flags,
      details: details,
      paynow: {
        blockId: payNowBlock.id,
        scheme: PAYNOW_SCHEME,
        isSgqr: isSgqr,
        proxyType: proxy.type,
        proxyTypeLabel: proxy.label,
        proxyTypeRaw: proxy.typeRaw,
        proxyRaw: proxy.raw,
        proxyDisplay: proxy.display,
        proxyValid: proxy.valid,
        name: payeeName,
        amount: amount,
        amountInvalid: amountInvalid,
        currencyRaw: currencyRaw,
        currencyCode: currencyInfo ? currencyInfo.code : null,
        reference: reference,
        expired: !!(expiry && expiry.valid && expiry.expired),
        expiry: expiry
      },
      crc: crc,
      raw: raw
    };
  }

  /* ------------------------------------------------------------------ */
  /* Main entry point                                                    */
  /* ------------------------------------------------------------------ */

  function analyze(rawInput, options) {
    if (typeof rawInput !== 'string') return emptyResult(rawInput);

    // Copying a wrapped line can add line breaks. They are not part of a QR payload.
    let raw = rawInput.replace(/^\uFEFF/, '').trim().replace(/[\r\n]+/g, '');
    if (!raw) return emptyResult(rawInput);

    const now = resolveNow(options);

    if (raw.length > MAX_TEXT_LENGTH) {
      return notPayNowResult(raw, {
        id: 'text-too-long',
        severity: 'high',
        title: 'This text is too long to be a PayNow code',
        detail: 'The text has ' + raw.length + ' characters. A PayNow QR payload is much shorter. It may not be QR text.',
        next: 'Check that you pasted only the text from the QR code, then try again.'
      }, [
        { label: 'Code type', value: 'Text (too long to be PayNow)' }
      ]);
    }

    if (isWebLink(raw)) return webLinkResult(raw);

    const root = parseTlv(raw);
    const payNowBlock = root.ok ? findPayNowBlock(root.map) : null;

    if (payNowBlock) {
      if (payNowBlock.malformed) {
        return damagedPayNowResult(raw, {
          id: 'damaged-paynow',
          severity: 'high',
          title: 'This PayNow code is damaged or incomplete',
          detail: 'The PayNow section of the code cannot be read. A character may be missing, or the text may be cut off.',
          next: 'Do not pay with this text. Ask the person or shop to show you their QR code again.'
        });
      }
      return analyzePayNow(payNowBlock, root, raw, now);
    }

    const mentionsPayNow = raw.toUpperCase().indexOf(PAYNOW_SCHEME) !== -1;
    if (mentionsPayNow) {
      return damagedPayNowResult(raw, {
        id: 'damaged-paynow',
        severity: 'high',
        title: 'This PayNow code is damaged or incomplete',
        detail: 'The text mentions PayNow, but its fields cannot be read. A character may be missing, or the text may be cut off.',
        next: 'Do not pay with this text. Ask the person or shop to show you their QR code again.'
      });
    }

    if (root.ok) {
      const schemes = collectOtherSchemes(root.map);
      const sgqr = hasSgqrMarker(root.map);
      let title;
      let detail;
      if (schemes.length) {
        title = 'This is not a PayNow code';
        detail = 'The QR code lists ' + schemes.map(function (name) { return quote(name); }).join(', ') + '. A PayNow code contains SG.PAYNOW. Paying through a different payment scheme can send your money somewhere you did not intend.';
      } else if (sgqr) {
        title = 'This SGQR code does not include PayNow';
        detail = 'The QR code is marked SG.SGQR, but it has no SG.PAYNOW block. This checker can only read the PayNow part of an SGQR code.';
      } else {
        title = 'This is not a PayNow code';
        detail = 'It has the structure of a payment QR code, but it does not contain a SG.PAYNOW block.';
      }
      const details = [{ label: 'Code type', value: sgqr ? 'SGQR (no PayNow block)' : 'Payment QR (not PayNow)' }];
      if (schemes.length) details.push({ label: 'Payment schemes', value: schemes.join(', '), mono: true });
      return notPayNowResult(raw, {
        id: 'not-paynow',
        severity: 'high',
        title: title,
        detail: detail,
        next: 'Do not pay this code as a PayNow transfer. Use the payment method you expected, or ask the person or shop for their PayNow QR.'
      }, details, 'other-payment');
    }

    const looksLikePayment = raw.indexOf('000201') === 0;
    if (looksLikePayment) {
      return notPayNowResult(raw, {
        id: 'damaged-payment',
        severity: 'high',
        title: 'This payment code is damaged or incomplete',
        detail: 'The text starts like a payment QR code, but its fields cannot be read. A character may be missing, or the text may be cut off.',
        next: 'Do not pay using this text. Ask the person or shop to show you the QR code again.'
      }, [
        { label: 'Code type', value: 'Payment QR (damaged or incomplete)' }
      ]);
    }

    return notPayNowResult(raw, {
      id: 'not-paynow-text',
      severity: 'high',
      title: 'This is not a PayNow code',
      detail: 'The text does not have the structure of a PayNow or SGQR payment code. It may be a QR code for something else, or only part of the text was pasted.',
      next: 'Do not pay using this text. Go back to the person or shop and ask for their PayNow QR code.'
    }, [
      { label: 'Code type', value: 'Text (not a PayNow code)' }
    ]);
  }

  return {
    analyze: analyze,
    crc16CcittFalse: crc16CcittFalse,
    parseTlv: parseTlv
  };
});
