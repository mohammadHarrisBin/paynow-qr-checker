// Generates the fictional sample PayNow QR used for screenshots and manual tests.
// Usage: npm run sample
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const QRCode = require('qrcode');
const samples = require('../samples.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const outputPath = path.resolve(here, '..', 'docs', 'sample-kopi-qr.png');
fs.mkdirSync(path.dirname(outputPath), { recursive: true });

await QRCode.toFile(outputPath, samples.kopi, {
  type: 'png',
  width: 720,
  margin: 4,
  errorCorrectionLevel: 'M',
  color: { dark: '#14231D', light: '#FFFFFF' }
});

console.log('Wrote ' + outputPath);
console.log('Payload: ' + samples.kopi);
