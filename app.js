/*
 * app.js
 * UI for the PayNow QR Checker. Everything runs in this browser tab.
 * No uploads, no analytics, no storage.
 */
(function () {
  'use strict';

  const parser = window.PayNowParser;
  const samples = window.PayNowSamples || {};
  const jsQR = window.jsQR;
  const MAX_FILE_BYTES = 20 * 1024 * 1024;

  const ICON_PATHS = {
    alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.2"/><circle cx="12" cy="16.4" r="0.7" fill="currentColor" stroke="none"/></svg>',
    caution: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.8 21.2 19.5H2.8L12 3.8Z"/><path d="M12 9.5v4.6"/><circle cx="12" cy="16.7" r="0.7" fill="currentColor" stroke="none"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8.2 12.3 2.5 2.5 5.2-5.3"/></svg>'
  };

  const LEVEL_COPY = {
    high: { chip: 'High risk', icon: 'alert' },
    caution: { chip: 'Check first', icon: 'caution' },
    clear: { chip: 'No red flags found', icon: 'check' }
  };

  const FLAG_LABELS = {
    high: 'High risk',
    caution: 'Check first',
    note: 'Note'
  };

  let activeTab = 'upload';
  let uploadBusy = false;
  let uploadSequence = 0;
  let currentFileUrl = null;
  let resultSource = null;

  let els = {};

  /* ------------------------------------------------------------------ */
  /* DOM helpers                                                         */
  /* ------------------------------------------------------------------ */

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, options, children) {
    const node = document.createElement(tag);
    if (options) {
      Object.keys(options).forEach(function (key) {
        const value = options[key];
        if (value === null || value === undefined) return;
        if (key === 'text') {
          node.textContent = value;
        } else if (key === 'className') {
          node.className = value;
        } else if (key === 'attrs') {
          Object.keys(value).forEach(function (name) {
            if (value[name] === null || value[name] === undefined || value[name] === false) return;
            node.setAttribute(name, value[name] === true ? '' : value[name]);
          });
        } else if (key === 'on') {
          Object.keys(value).forEach(function (eventName) {
            node.addEventListener(eventName, value[eventName]);
          });
        } else {
          node[key] = value;
        }
      });
    }
    if (children) {
      (Array.isArray(children) ? children : [children]).forEach(function (child) {
        if (child === null || child === undefined) return;
        node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
      });
    }
    return node;
  }

  function svgIcon(name, size) {
    const template = document.createElement('template');
    template.innerHTML = ICON_PATHS[name] || ICON_PATHS.alert;
    const svg = template.content.firstElementChild;
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    return svg;
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function scrollBehavior() {
    return prefersReducedMotion() ? 'auto' : 'smooth';
  }

  function nextFrame() {
    return new Promise(function (resolve) {
      if (window.requestAnimationFrame) window.requestAnimationFrame(function () { resolve(); });
      else window.setTimeout(resolve, 0);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Tabs                                                                */
  /* ------------------------------------------------------------------ */

  function activateTab(name, moveFocus) {
    activeTab = name;
    const tabs = [els.tabUpload, els.tabText];
    tabs.forEach(function (tab) {
      const selected = tab.id === 'tab-' + name;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.tabIndex = selected ? 0 : -1;
      tab.classList.toggle('is-active', selected);
    });
    els.panelUpload.hidden = name !== 'upload';
    els.panelText.hidden = name !== 'text';
    if (moveFocus) $('tab-' + name).focus();
  }

  function initTabs() {
    els.tabUpload = $('tab-upload');
    els.tabText = $('tab-text');
    els.panelUpload = $('panel-upload');
    els.panelText = $('panel-text');

    const tabs = [els.tabUpload, els.tabText];
    tabs.forEach(function (tab, index) {
      tab.addEventListener('click', function () {
        activateTab(tab.id === 'tab-upload' ? 'upload' : 'text', false);
      });
      tab.addEventListener('keydown', function (event) {
        let nextIndex = null;
        if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
        else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = tabs.length - 1;
        if (nextIndex === null) return;
        event.preventDefault();
        activateTab(tabs[nextIndex].id.slice('tab-'.length), true);
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Result rendering                                                    */
  /* ------------------------------------------------------------------ */

  function buildStopBox() {
    const title = el('h3', { id: 'stop-title', text: 'Stop. Do not pay yet.' });
    const line = el('p', { className: 'stop-line' });
    line.append(
      'Do not pay this code. Check with the person through a second channel you already trust. Then report it through the ',
      el('a', {
        href: 'https://www.scamshield.gov.sg/',
        attrs: { target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'ScamShield app or website (opens in a new tab)' },
        text: 'ScamShield app or website'
      }),
      ' or call the police hotline on ',
      el('a', { href: 'tel:18002550000', text: '1800-255-0000' }),
      '.'
    );
    const small = el('p', { className: 'stop-small' });
    small.append(
      'If you already paid, call your bank first. If you are not sure whether it is a scam, call the ScamShield Helpline on ',
      el('a', { href: 'tel:1799', text: '1799' }),
      '.'
    );
    return el('div', {
      className: 'stop-box',
      attrs: { role: 'group', 'aria-labelledby': 'stop-title' }
    }, [
      el('div', { className: 'stop-icon' }, [svgIcon('alert', 21)]),
      el('div', {}, [title, line, small])
    ]);
  }

  function buildFlagsSection(heading, flags) {
    const list = el('ul', { className: 'flag-list' });
    flags.forEach(function (flag) {
      const head = el('div', { className: 'flag-head' }, [
        el('span', { className: 'flag-tag', text: FLAG_LABELS[flag.severity] || flag.severity }),
        el('h4', { text: flag.title })
      ]);
      const detail = el('p', { text: flag.detail });
      const next = el('p', { className: 'flag-next' }, [
        el('strong', { text: 'What to do next: ' }),
        document.createTextNode(flag.next)
      ]);
      list.appendChild(el('li', { className: 'flag flag--' + flag.severity }, [head, detail, next]));
    });
    return el('div', { className: 'result-section' }, [
      el('h3', { className: 'section-title', text: heading }),
      list
    ]);
  }

  function showResult(result, source) {
    const container = els.result;
    const level = LEVEL_COPY[result.level] ? result.level : 'high';
    const levelCopy = LEVEL_COPY[level];

    container.className = 'result result--' + level;
    container.replaceChildren();
    resultSource = source || null;

    const topline = el('div', { className: 'result-topline' }, [
      el('span', { className: 'chip' }, [
        svgIcon(levelCopy.icon, 15),
        el('span', { text: levelCopy.chip })
      ])
    ]);

    const title = el('h2', {
      className: 'result-title',
      id: 'result-title',
      text: result.headline,
      attrs: { tabindex: '-1' }
    });

    container.append(
      topline,
      title,
      el('p', { className: 'result-summary', text: result.summary })
    );

    if (result.stop) {
      container.appendChild(buildStopBox());
    } else {
      container.appendChild(el('div', { className: 'next-box' }, [
        el('p', { className: 'next-label', text: 'What to do next' }),
        el('p', { className: 'next-text', text: result.next })
      ]));
    }

    if (result.details && result.details.length) {
      const list = el('dl', { className: 'details' });
      result.details.forEach(function (row) {
        list.appendChild(el('div', { className: 'detail-row' }, [
          el('dt', { text: row.label }),
          el('dd', { className: row.mono ? 'is-mono' : null, text: row.value })
        ]));
      });
      container.appendChild(el('div', { className: 'result-section' }, [
        el('h3', { className: 'section-title', text: 'What this code says' }),
        list
      ]));
    }

    const warnings = result.flags.filter(function (flag) { return flag.severity !== 'note'; });
    const notes = result.flags.filter(function (flag) { return flag.severity === 'note'; });
    if (warnings.length) container.appendChild(buildFlagsSection('What to check', warnings));
    if (notes.length) container.appendChild(buildFlagsSection('Good to know', notes));

    const checkAnother = el('button', {
      className: 'btn btn-quiet btn-small',
      type: 'button',
      id: 'check-another',
      text: 'Check another code'
    });
    checkAnother.addEventListener('click', resetChecker);

    container.appendChild(el('div', { className: 'result-foot' }, [
      el('p', {
        className: 'result-reminder',
        text: 'This checker only reads what the QR text says. It has not verified the payee. Check the registered name in your bank app before you pay.'
      }),
      checkAnother
    ]));

    container.hidden = false;
    els.liveStatus.textContent = levelCopy.chip + '. ' + result.headline + '. Details are below the checker.';

    container.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
    title.focus({ preventScroll: true });
  }

  function hideResult() {
    els.result.hidden = true;
    els.result.replaceChildren();
    els.result.className = 'result';
    resultSource = null;
  }

  function hideResultIfSource(source) {
    if (resultSource === source) hideResult();
  }

  /* ------------------------------------------------------------------ */
  /* Text input                                                          */
  /* ------------------------------------------------------------------ */

  function clearTextError() {
    els.textError.textContent = '';
    els.textError.hidden = true;
    els.textarea.removeAttribute('aria-invalid');
  }

  function showTextError(message) {
    els.textError.textContent = message;
    els.textError.hidden = false;
    els.textarea.setAttribute('aria-invalid', 'true');
    els.textarea.focus();
  }

  function checkText(raw) {
    clearTextError();
    const result = parser.analyze(raw);
    if (!result || result.kind === 'empty') {
      showTextError((result && result.error) || 'Paste the QR text first, or upload a screenshot of the code.');
      return;
    }
    showResult(result, 'text');
  }

  function initText() {
    els.textarea = $('qr-text');
    els.textError = $('qr-text-error');
    els.checkText = $('check-text');
    els.sampleSelect = $('sample-select');

    els.textarea.addEventListener('input', clearTextError);

    els.checkText.addEventListener('click', function () {
      checkText(els.textarea.value);
    });

    els.textarea.addEventListener('keydown', function (event) {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        els.checkText.click();
      }
    });

    els.sampleSelect.addEventListener('change', function () {
      const key = els.sampleSelect.value;
      els.sampleSelect.value = '';
      if (!key || !Object.prototype.hasOwnProperty.call(samples, key)) return;
      els.textarea.value = samples[key];
      clearTextError();
      checkText(samples[key]);
      // Let the first example be loaded again straight away.
      els.sampleSelect.value = '';
    });
  }

  /* ------------------------------------------------------------------ */
  /* Image input and QR decoding                                         */
  /* ------------------------------------------------------------------ */

  function isImageFile(file) {
    if (!file) return false;
    if (file.type && file.type.indexOf('image/') === 0) return true;
    return !!(file.name && /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name));
  }

  function clearUploadError() {
    if (!els.uploadStatus) return;
    els.uploadStatus.textContent = '';
    els.uploadStatus.hidden = true;
  }

  function showUploadError(message) {
    els.uploadStatus.textContent = message;
    els.uploadStatus.hidden = false;
  }

  function releaseFileUrl() {
    if (currentFileUrl) {
      URL.revokeObjectURL(currentFileUrl);
      currentFileUrl = null;
    }
  }

  function setUploadBusy(busy) {
    uploadBusy = busy;
    els.fileInput.disabled = busy;
    els.clearFile.disabled = busy;
    els.dropzone.classList.toggle('is-busy', busy);
    if (busy) els.panelUpload.setAttribute('aria-busy', 'true');
    else els.panelUpload.removeAttribute('aria-busy');
  }

  function clearUploadState() {
    releaseFileUrl();
    els.thumb.removeAttribute('src');
    els.thumb.alt = 'Preview of the uploaded screenshot';
    els.fileName.textContent = '';
    els.fileStatus.textContent = '';
    els.fileStatus.className = 'file-status';
    els.fileRow.hidden = true;
    clearUploadError();
    // Let the browser paint the empty state before another heavy image is handled.
    els.fileInput.value = '';
  }

  function loadImage(url) {
    return new Promise(function (resolve, reject) {
      const img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('The image could not be opened.')); };
      img.src = url;
    });
  }

  function yieldToPage() {
    return new Promise(function (resolve) { window.setTimeout(resolve, 0); });
  }

  async function decodeQrFromImage(img) {
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) return null;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('This browser cannot read the image on a canvas.');

    const minSide = Math.min(width, height);
    const passes = [
      // The whole image, including small or large screenshots.
      { sx: 0, sy: 0, sw: width, sh: height, limit: 1800, maxScale: 2 },
      // A wide center band, for QR codes sitting in the middle of a tall screenshot.
      { sx: 0, sy: Math.round(height * 0.2), sw: width, sh: Math.round(height * 0.6), limit: 1600, maxScale: 2 },
      // Center square crops, upscaled, for QR codes inside a chat bubble or receipt.
      { sx: Math.round((width - minSide * 0.8) / 2), sy: Math.round((height - minSide * 0.8) / 2), sw: Math.round(minSide * 0.8), sh: Math.round(minSide * 0.8), limit: 1400, maxScale: 2 },
      { sx: Math.round((width - minSide * 0.45) / 2), sy: Math.round((height - minSide * 0.45) / 2), sw: Math.round(minSide * 0.45), sh: Math.round(minSide * 0.45), limit: 1200, maxScale: 3 },
      // Top and bottom halves, for QR codes near an edge of a screenshot.
      { sx: 0, sy: 0, sw: width, sh: Math.round(height * 0.55), limit: 1600, maxScale: 2 },
      { sx: 0, sy: Math.round(height * 0.45), sw: width, sh: Math.round(height * 0.55), limit: 1600, maxScale: 2 }
    ];

    try {
      for (let i = 0; i < passes.length; i++) {
        const pass = passes[i];
        if (pass.sw <= 0 || pass.sh <= 0) continue;

        const scale = Math.min(pass.limit / Math.max(pass.sw, pass.sh), pass.maxScale);
        const canvasWidth = Math.max(1, Math.round(pass.sw * scale));
        const canvasHeight = Math.max(1, Math.round(pass.sh * scale));

        canvas.width = canvasWidth;
        canvas.height = canvasHeight;
        ctx.imageSmoothingEnabled = true;
        if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvasWidth, canvasHeight);
        ctx.drawImage(img, pass.sx, pass.sy, pass.sw, pass.sh, 0, 0, canvasWidth, canvasHeight);

        const pixels = ctx.getImageData(0, 0, canvasWidth, canvasHeight);
        const code = jsQR(pixels.data, canvasWidth, canvasHeight, { inversionAttempts: 'attemptBoth' });
        if (code && code.data) return code.data;

        // Keep the page responsive between decoding passes.
        if (i < passes.length - 1) await yieldToPage();
      }
      return null;
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  async function handleFile(file) {
    if (uploadBusy || !file) return;

    if (!isImageFile(file)) {
      showUploadError('That file is not an image. Choose a screenshot of the QR code, such as a PNG or JPG.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      showUploadError('That image is larger than 20 MB. Crop it closer to the QR code and try again.');
      return;
    }
    if (typeof jsQR !== 'function') {
      showUploadError('The QR reader did not load. Reload the page and try again.');
      return;
    }

    const sequence = ++uploadSequence;
    const displayName = file.name || 'Pasted screenshot';
    setUploadBusy(true);
    clearUploadError();
    hideResult();

    releaseFileUrl();
    currentFileUrl = URL.createObjectURL(file);
    els.thumb.src = currentFileUrl;
    els.thumb.alt = 'Preview of ' + displayName;
    els.fileName.textContent = displayName;
    els.fileStatus.textContent = 'Reading the QR code…';
    els.fileStatus.className = 'file-status';
    els.fileRow.hidden = false;

    await nextFrame();

    try {
      const img = await loadImage(currentFileUrl);
      if (sequence !== uploadSequence) return;

      const data = await decodeQrFromImage(img);
      if (sequence !== uploadSequence) return;

      if (!data) {
        els.fileStatus.textContent = 'No QR code found in this image';
        els.fileStatus.className = 'file-status is-error';
        showUploadError('No QR code found in that image. Try a sharper screenshot with the whole code visible, or switch to “Paste text” and paste the QR text.');
        return;
      }

      const result = parser.analyze(data);
      if (!result || result.kind === 'empty') {
        els.fileStatus.textContent = 'The QR code was empty';
        els.fileStatus.className = 'file-status is-error';
        showUploadError('That QR code is empty. Try another screenshot, or switch to “Paste text” and paste the QR text.');
        return;
      }

      els.fileStatus.textContent = 'QR code found. The result is below.';
      els.fileStatus.className = 'file-status is-ok';
      showResult(result, 'file');
    } catch (error) {
      if (sequence !== uploadSequence) return;
      els.fileStatus.textContent = 'Could not read this image';
      els.fileStatus.className = 'file-status is-error';
      showUploadError('This image could not be checked. Try a PNG or JPG screenshot, or switch to “Paste text” and paste the QR text.');
    } finally {
      if (sequence === uploadSequence) setUploadBusy(false);
    }
  }

  function initUpload() {
    els.fileInput = $('qr-file');
    els.dropzone = $('dropzone');
    els.fileRow = $('file-row');
    els.thumb = $('file-thumb');
    els.fileName = $('file-name');
    els.fileStatus = $('file-status');
    els.uploadStatus = $('upload-status');
    els.clearFile = $('clear-file');

    els.fileInput.addEventListener('change', function () {
      const file = els.fileInput.files && els.fileInput.files[0];
      els.fileInput.value = '';
      if (file) handleFile(file);
    });

    els.clearFile.addEventListener('click', function () {
      if (uploadBusy) return;
      uploadSequence++;
      clearUploadState();
      hideResultIfSource('file');
      els.fileInput.focus();
    });

    function draggingFiles(event) {
      const types = event.dataTransfer && event.dataTransfer.types;
      if (!types) return false;
      for (let i = 0; i < types.length; i++) {
        if (types[i] === 'Files') return true;
      }
      return false;
    }

    els.dropzone.addEventListener('dragenter', function (event) {
      if (uploadBusy || !draggingFiles(event)) return;
      event.preventDefault();
      els.dropzone.classList.add('is-dragging');
    });

    els.dropzone.addEventListener('dragover', function (event) {
      if (uploadBusy || !draggingFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      els.dropzone.classList.add('is-dragging');
    });

    els.dropzone.addEventListener('dragleave', function (event) {
      if (!els.dropzone.contains(event.relatedTarget)) {
        els.dropzone.classList.remove('is-dragging');
      }
    });

    els.dropzone.addEventListener('drop', function (event) {
      if (!draggingFiles(event)) return;
      event.preventDefault();
      els.dropzone.classList.remove('is-dragging');
      if (uploadBusy) return;
      const files = event.dataTransfer.files;
      if (files && files.length) handleFile(files[0]);
    });

    // A copied screenshot can be pasted straight into the page.
    document.addEventListener('paste', function (event) {
      if (activeTab !== 'upload' || uploadBusy) return;
      const clipboard = event.clipboardData;
      if (!clipboard) return;

      let imageFile = null;
      if (clipboard.items) {
        for (let i = 0; i < clipboard.items.length; i++) {
          const item = clipboard.items[i];
          if (item.kind === 'file' && item.type && item.type.indexOf('image/') === 0) {
            imageFile = item.getAsFile();
            if (imageFile) break;
          }
        }
      }
      if (!imageFile && clipboard.files) {
        for (let i = 0; i < clipboard.files.length; i++) {
          if (isImageFile(clipboard.files[i])) {
            imageFile = clipboard.files[i];
            break;
          }
        }
      }
      if (imageFile) {
        event.preventDefault();
        handleFile(imageFile);
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Reset                                                               */
  /* ------------------------------------------------------------------ */

  function resetChecker() {
    uploadSequence++;
    setUploadBusy(false);
    clearUploadState();
    clearTextError();
    els.textarea.value = '';
    els.sampleSelect.value = '';
    hideResult();
    els.liveStatus.textContent = '';

    const target = activeTab === 'upload' ? els.fileInput : els.textarea;
    $('checker').scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
    target.focus({ preventScroll: true });
  }

  /* ------------------------------------------------------------------ */
  /* Start                                                               */
  /* ------------------------------------------------------------------ */

  function init() {
    els.result = $('result');
    els.liveStatus = $('live-status');

    if (!parser) {
      const card = document.querySelector('.checker-card');
      if (card) {
        card.appendChild(el('p', {
          className: 'form-status',
          text: 'The checker script did not load. Reload the page and try again.'
        }));
      }
      return;
    }

    initTabs();
    initUpload();
    initText();
    activateTab('upload', false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
