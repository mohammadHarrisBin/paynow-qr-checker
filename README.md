# PayNow QR Checker

![PayNow QR Checker banner](docs/banner.png)

Check a PayNow or SGQR payment QR code **before** you pay. Upload a screenshot or paste the QR text. The checker reads the code in your browser and explains what it says: who is being paid, how much, the reference, and what looks wrong.

**Live app:** [mohammadharrisbin.github.io/paynow-qr-checker](https://mohammadharrisbin.github.io/paynow-qr-checker/)

Free, no login, no server. Nothing is uploaded or stored.

## What it does

- **Check a screenshot.** Drop in an image, choose a file, or paste a copied screenshot. The QR code is decoded on your device with [jsQR](https://github.com/cozmo/jsQR), bundled in `vendor/`.
- **Check QR text.** Paste the text from a PayNow or SGQR code, or load one of four made-up examples. `Ctrl+Enter` or `Cmd+Enter` submits.
- **Read the code plainly.** It shows:
  - the proxy type: mobile number, UEN or VPA;
  - the payee ID, formatted for reading;
  - the payee name written in the code, if there is one;
  - the amount, and whether the code fixes it or lets the payer change it;
  - the currency;
  - the reference and the expiry date, if present.
- **Point out red flags.** It warns about:
  - a fixed amount, or an amount filled in by the code (check it before you pay);
  - a plain web link instead of a PayNow code;
  - a mobile number that is not a valid Singapore mobile number;
  - a UEN or VPA that does not look right;
  - a reference that pushes urgency, such as “pay now” or “account closed”;
  - a missing or mismatched checksum;
  - a currency other than SGD, a country other than Singapore, an expired or unreadable expiry date, or a damaged PayNow code;
  - any code that is not PayNow: another payment scheme, an SGQR code without a PayNow block, or plain text.
- **Give a next step for each case.** Every warning comes with a short, calm action in plain English. High-risk results show one clear stop box: do not pay, check with the person through a second channel, and report it through the ScamShield app or website or call the police hotline on **1800-255-0000**. If you already paid, call your bank first. If you are unsure, the ScamShield Helpline is **1799**.
- **Explain the name check.** A four-step guide explains how to check the registered PayNow name safely in your bank app before you confirm.

## What it does not do

This tool explains what the text inside a QR code says and points out red flags. **It does not verify a payee, look up PayNow registrations, or guarantee that a payment is safe.** Anyone can type a payee name into a QR code. The registered name your bank app shows before you confirm is the name that matters.

It is not affiliated with PayNow, SGQR, the Association of Banks in Singapore, or any bank.

## Why it exists

PayNow QR codes are easy to share in a chat and easy to fake. A seller or a “friend” sends a screenshot, you scan it, and the money goes to whoever owns the mobile number, UEN or VPA in that code. Looking at the code, or at a screenshot of it, does not tell you who that is.

This app is a quick, private first check. It reads the code out loud, so to speak, and points at the parts that deserve a second look. Then it sends you to the check that actually matters: the registered name in your bank app.

## Screenshots

All screenshots are of the running app. The sample QR used for the upload screenshot is generated locally from a fictional payload with `npm run sample` (see [docs/sample-kopi-qr.png](docs/sample-kopi-qr.png)).

**Upload a screenshot.** The checker decodes the generated café QR in the browser, shows the fields, and marks the fixed S$12.50 amount for a check before paying.

![Desktop screenshot of the checker after uploading a sample PayNow QR code](docs/screenshot-upload.png)

**A high-risk result on a phone.** The urgent reference triggers the stop box with the second-channel check and the police hotline.

<img src="docs/screenshot-mobile-urgent.png" alt="Mobile screenshot of a high-risk result with the stop box and police hotline" width="320">

**The name-check guide.** The bottom of the page explains how to read the registered PayNow name before confirming.

![Screenshot of the guide titled How to check a PayNow name safely](docs/screenshot-guide.png)

The banner at the top of this README is 1280 × 640. Its source is [scripts/banner.html](scripts/banner.html). All five images in `docs/` are made by `npm run docs`, which drives the running app with Playwright. The manual “Regenerate docs images” workflow runs the same command.

## Run it locally

There is no build step. Every runtime file is in the repository, including the QR library and fonts.

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

Or run `npm start`, which uses the same command. Any static file server works. You can also open `index.html` straight from disk: the checks still work, but browsers may block the bundled font files under `file://`, so a local server is recommended for the intended look.

`npm install` is only needed for the tests and for regenerating the sample QR image. Regenerating the screenshots also needs Playwright with Chromium (`npm install --no-save --no-package-lock playwright@1.66.1` and `npx playwright install chromium`, then `npm run docs`). The running site has no npm dependencies at runtime.

```sh
npm install
npm test
npm run sample   # rewrites docs/sample-kopi-qr.png
```

The tests use Node's built-in test runner (Node 18 or later). The app needs a modern browser with JavaScript and canvas.

## How it works

1. **Decode the image.** `app.js` loads the chosen image through an object URL and draws it onto a canvas. It runs jsQR over up to six passes (whole image, a centre band, two centre crops, and top/bottom halves) and tries inverted colours too. If no QR is found, it says so and suggests a tighter screenshot or pasting the text.
2. **Parse the text.** `paynow.js` reads EMVCo-style TLV fields: a two-digit ID, a two-digit length, then the value. It finds the PayNow block (`SG.PAYNOW`) inside merchant account fields 26–51 and reads the root fields around it.
3. **Check the details.** It checks formats, the checksum, expiry, currency, country, and wording in the reference. Each finding gets a severity (`high`, `caution`, or `note`), a plain explanation, and a next step. Notes never raise the risk level.
4. **Render the result.** `app.js` builds the result with DOM nodes and `textContent`. QR text is never inserted as HTML.

### Fields read

| Where | Field | Meaning in this checker |
| --- | --- | --- |
| PayNow block `00` | `SG.PAYNOW` | Identifies the payment scheme as PayNow. |
| `01` | Proxy type | `0` mobile number, `2` UEN, `3` VPA. Other values are flagged. |
| `02` | Proxy value | The payee ID: `+65` and 8 digits for a mobile; a UEN; or a VPA such as `+6591234567#GRAB`. |
| `03` | Amount editable | `0` means the payer cannot change the amount; `1` means the payer can. |
| `04` | Expiry | `YYYYMMDD`, `YYYYMMDDHHMM` or `YYYYMMDDHHMMSS`, read as Singapore time. |
| `53` | Currency | `702` is SGD. PayNow uses SGD. |
| `54` | Amount | Optional. Must be positive with at most two decimal places. |
| `58` | Country | PayNow codes are marked `SG`. |
| `59` | Payee name | The name written in the code. It is not the registered PayNow name. `NA` or an empty value is shown as not included. |
| `62` / `01` | Reference | The bill number or note shown as the payment reference. |
| `63` | Checksum | CRC-16/CCITT-FALSE over everything through the literal `6304`, compared with the 4 hex characters at the end. |

The mobile check is `+65` followed by 8 digits starting with 8 or 9. The UEN check is a shape check: 9 or 10 letters and digits, or 12 to 13 with a suffix, with both letters and digits. The VPA check accepts `+(country code)(number)#(wallet ID)` or `UEN(uen)#(wallet ID)`. None of these checks confirms that an ID exists or belongs to the person named in the code.

Urgency detection is a keyword pattern over the reference. It includes phrases such as “pay now”, “urgent”, “final notice”, “account closed”, “account will be suspended”, “within 24 hours”, “last chance”, “OTP” and “Singpass”. A bare “PayNow” is not treated as urgent.

### Files

| File | Purpose |
| --- | --- |
| `index.html`, `styles.css` | Page structure and styles. One column, responsive, light theme. |
| `app.js` | Tabs, upload/drop/paste handling, image decoding, result rendering, reset. |
| `paynow.js` | PayNow/SGQR parser and red-flag analysis. Runs in the browser and in Node for tests. |
| `samples.js` | Fictional example payloads used by the picker and the QR generator. |
| `vendor/jsQR.js` | Bundled QR decoder (Apache-2.0). |
| `assets/fonts/` | Bundled Public Sans and Newsreader font files and licences (SIL OFL 1.1). |
| `tests/` | Node tests for the parser and examples. |
| `scripts/generate-sample-qr.mjs` | Makes `docs/sample-kopi-qr.png` with the `qrcode` package. |
| `scripts/banner.html` | Source for `docs/banner.png`. |
| `scripts/generate-docs.mjs` | Regenerates the sample QR, screenshots and banner with Playwright. |
| `docs/` | Banner, screenshots and the generated sample QR. |

## Privacy

Nothing leaves your browser.

- The page makes no `fetch`, XHR, WebSocket or `sendBeacon` calls. There is no server, no analytics, no cookie, and no `localStorage` or `sessionStorage` use.
- Screenshots are read with an in-memory object URL and drawn on a canvas. The image is not uploaded.
- QR text is processed in the tab and is not stored.
- Every script, font and style is loaded from this repository. After the page loads, the checker works offline.
- Links to ScamShield, the phone hotline, GitHub and the licence leave the page only when you click them.

The only network requests are the static files for this page when you first open it.

## Tests

```sh
npm test
```

`tests/paynow.test.js` covers valid mobile, UEN and VPA codes; amounts and references; fixed and editable amounts; urgency wording; web links; bad phone numbers, UENs and VPAs; checksum mismatches and missing checksums; expiry dates and time zones; non-SGD currency; non-PayNow payment schemes and SGQR codes without PayNow; plain text, damaged and empty input. It also checks a published sample payload from [link2qr.com](https://link2qr.com/paynow-qr-code) whose checksum matches this implementation. `tests/samples.test.js` checks that the four built-in examples produce the results the page describes.

## Limits

- **No payee verification.** The checker cannot look up who owns a mobile number, UEN or VPA. It cannot tell whether a business is real.
- **A valid checksum is not a safety mark.** The checksum catches damaged text or edits made without recalculating it. A scammer can make a fresh, valid QR code with their own details.
- **Urgency detection is a keyword heuristic.** It can miss unusual wording. It can also flag a legitimate reference that uses urgent words.
- **Format checks are shape checks.** A phone number, UEN or VPA can have the right shape and still be unregistered or belong to someone else.
- **Proxy types are limited.** PayNow proxy types 0 (mobile), 2 (UEN) and 3 (VPA) are read. Other proxy types are flagged as unknown rather than guessed at.
- **SGQR support is PayNow-only.** For an SGQR code with several payment schemes, the checker reads the PayNow block. Without one, it lists other scheme IDs it can see and flags the code as not PayNow. It does not parse those other schemes.
- **Image decoding can fail.** Tiny, blurred, cropped or stylised QR codes may not decode. Crop closer to the code and try again, or paste the QR text.
- **Expiry is interpreted, not enforced.** Expiry timestamps are read as Singapore time. Whether a bank app accepts an expired code is up to that app.
- **Payee names in codes are typed by whoever made the code.** Read the registered name in your bank app before you confirm.

## Licence

[MIT](LICENSE). You can use, change and share this code with attribution.

Third-party components keep their own licences: jsQR is Apache-2.0; Public Sans and Newsreader are under the SIL Open Font License 1.1. The licence texts are in `vendor/` and `assets/fonts/`. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
