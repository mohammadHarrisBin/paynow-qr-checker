// Regenerates the sample QR, real app screenshots and the 1280x640 banner.
// Needs Playwright with Chromium:
//   npm install --no-save --no-package-lock playwright@1.66.1
//   npx playwright install chromium
//   npm run docs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const docsDir = path.join(root, 'docs');
const samplePath = path.join(docsDir, 'sample-kopi-qr.png');

// 1. Build the fictional sample QR first. The screenshots use this same image.
execFileSync(process.execPath, [path.join(here, 'generate-sample-qr.mjs')], { stdio: 'inherit' });

// 2. Serve the repository on a local, random port so fonts and scripts load as they do in production.
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  } catch (error) {
    res.writeHead(400).end('Bad request');
    return;
  }
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.resolve(root, relative);
  if (filePath !== root && !filePath.startsWith(root + path.sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = 'http://127.0.0.1:' + server.address().port + '/';

const browser = await chromium.launch({ args: ['--no-sandbox'] });

async function openPage(context) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  return { page, errors };
}

try {
  // 3. Banner, exactly 1280x640.
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.goto(baseUrl + 'scripts/banner.html', { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(docsDir, 'banner.png') });
    await context.close();
  }

  // 4. Desktop upload flow, using the generated sample QR.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1 });
    const { page, errors } = await openPage(context);
    await page.setInputFiles('#qr-file', samplePath);
    await page.waitForSelector('#result:not([hidden])', { timeout: 15000 });
    await page.waitForTimeout(900);
    const metrics = await page.evaluate(() => {
      const checker = document.querySelector('#checker').getBoundingClientRect();
      const result = document.querySelector('#result').getBoundingClientRect();
      return {
        checkerTop: checker.top + window.scrollY,
        resultBottom: result.bottom + window.scrollY
      };
    });
    const topMargin = 28;
    const height = Math.ceil(metrics.resultBottom - metrics.checkerTop + topMargin + 32);
    await page.setViewportSize({ width: 1440, height });
    await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), metrics.checkerTop - topMargin);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(docsDir, 'screenshot-upload.png') });
    if (errors.length) throw new Error('Upload screenshot page errors: ' + errors.join(' | '));
    await context.close();
  }

  // 5. Mobile high-risk result, from the made-up urgent example.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const { page, errors } = await openPage(context);
    await page.click('#tab-text');
    await page.selectOption('#sample-select', 'urgent');
    await page.waitForSelector('#result:not([hidden])');
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(docsDir, 'screenshot-mobile-urgent.png') });
    if (errors.length) throw new Error('Mobile screenshot page errors: ' + errors.join(' | '));
    await context.close();
  }

  // 6. The name-check guide.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1 });
    const { page, errors } = await openPage(context);
    const metrics = await page.evaluate(() => {
      const guide = document.querySelector('#name-guide').getBoundingClientRect();
      const honesty = document.querySelector('.honesty').getBoundingClientRect();
      return {
        guideTop: guide.top + window.scrollY,
        guideHeight: honesty.top - guide.top
      };
    });
    const topMargin = 28;
    const height = Math.ceil(metrics.guideHeight + topMargin - 8);
    await page.setViewportSize({ width: 1440, height });
    await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), metrics.guideTop - topMargin);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(docsDir, 'screenshot-guide.png') });
    if (errors.length) throw new Error('Guide screenshot page errors: ' + errors.join(' | '));
    await context.close();
  }
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

// 7. Report the sizes of the generated files.
const expected = {
  'banner.png': [1280, 640],
  'screenshot-upload.png': [1440, null],
  'screenshot-mobile-urgent.png': [780, 1688],
  'screenshot-guide.png': [1440, null],
  'sample-kopi-qr.png': [720, 720]
};
for (const name of Object.keys(expected)) {
  const buffer = fs.readFileSync(path.join(docsDir, name));
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const [wantWidth, wantHeight] = expected[name];
  if (width !== wantWidth || (wantHeight !== null && height !== wantHeight)) {
    throw new Error(name + ' is ' + width + 'x' + height + ', expected ' + wantWidth + 'x' + (wantHeight || 'any'));
  }
  console.log(name + ': ' + width + 'x' + height + ', ' + Math.round(buffer.length / 1024) + ' KB');
}
