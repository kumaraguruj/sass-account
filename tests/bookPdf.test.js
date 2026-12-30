// "Download PDF" on the BankBook and CashBook screens, in the React app.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createWorld, loadPage, sleep } = require('./harness');

const react = loadPage(path.join(__dirname, '..', 'app', 'dist-test', 'index.html'));

/** Waits for the screen to catch up, so that a slow machine does not fail the test. */
async function until(check, what) {
  for (let i = 0; i < 250; i++) {
    if (check()) return;
    await sleep(20);
  }
  assert.fail(`Still waiting for: ${what}`);
}
async function onDevice(fn) {
  const world = createWorld({ today: '2026-12-24' });
  try {
    const d = await world.device({ page: react });
    await until(() => d.doc.querySelectorAll('#bankTableBody tr').length === 2, 'the books');
    const files = [];
    const w = d.doc.defaultView;
    w.URL.createObjectURL = blob => { files.push(blob); return 'blob:test'; };
    w.URL.revokeObjectURL = () => {};
    w.HTMLAnchorElement.prototype.dispatchEvent = function () { files.push(this.download); return true; };
    await fn(d, files);
  } finally { await sleep(50); world.close(); }
}
const pick = (d, id, value) => {
  const el = d.doc.getElementById(id), w = d.doc.defaultView;
  Object.getOwnPropertyDescriptor((el.tagName === 'SELECT' ? w.HTMLSelectElement : w.HTMLInputElement).prototype, 'value').set.call(el, value);
  el.dispatchEvent(new w.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
};
const download = async (d, files, button, name, toast) => {
  files.length = 0;
  d.doc.getElementById(button).click();
  await until(() => files.includes(name), name);
  assert.ok(files.find(f => typeof f === 'object').size > 1000);
  await until(() => d.doc.body.textContent.includes(toast), toast);
};

test('each book downloads as its own PDF, from its screen and from Import / Export', () => onDevice(async (d, files) => {
  const before = JSON.stringify(d.state);
  await download(d, files, 'btnDownloadBankPdf', 'BankBook_2026.pdf', 'Downloaded BankBook PDF: all 2 entries.');
  await download(d, files, 'btnDownloadCashPdf', 'CashBook_2026.pdf', 'Downloaded CashBook PDF: all 2 entries.');
  await download(d, files, 'btnDownloadCashPdfPanel', 'CashBook_2026.pdf', 'Downloaded CashBook PDF');
  assert.equal(JSON.stringify(d.state), before);
}));

test('the PDF follows the filters on the screen', () => onDevice(async (d, files) => {
  pick(d, 'cashMonthFilter', '2026-05');
  await download(d, files, 'btnDownloadCashPdf', 'CashBook_2026-05.pdf', 'the 2 entries shown by your filters');
  pick(d, 'cashSearch', 'tea');
  await until(() => d.doc.querySelectorAll('#cashTableBody tr').length === 1, 'one entry');
  await download(d, files, 'btnDownloadCashPdf', 'CashBook_2026-05_filtered.pdf', 'the 1 entry shown by your filters');
  pick(d, 'cashSearch', 'nothing like this');
  await until(() => d.doc.getElementById('btnDownloadCashPdf').disabled, 'the button to switch off');
}));
