// The bank reconciliation on the Cheques screen, in the React app.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createWorld, loadPage, sleep } = require('./harness');

const react = loadPage(path.join(__dirname, '..', 'app', 'dist-test', 'index.html'));

const BANK = [['S No', 'Date', 'Particular', 'Purpose', 'Reference', 'Inward', 'Outward', 'Bank Balance'],
  ['', '01/04/2026', 'Opening Balance', '', '', '90000', '', '90000'],
  ['1', '15/12/2026', 'Hall owner', 'Rent', '100001', '', '4000', '']];
const CHEQUES = [['S No', 'Issued Date', 'Cheque Number', 'Cheque Name', 'Purpose', 'Amount', 'Cleared Date', 'Status'],
  ['1', '15/12/2026', '100001', 'Hall owner', 'Rent', '4000', '', 'Pending', 'Cheque']];

async function inWorld(fn) {
  const world = createWorld({ today: '2026-12-24', tabs: { 'Bank Book': BANK, 'Cheques Issued': CHEQUES } });
  try { await fn(world); } finally { await sleep(50); world.close(); }
}
const text = (d, id) => d.doc.getElementById(id)?.textContent ?? '';
const type = async (d, id, value) => {
  const el = d.doc.getElementById(id), win = d.doc.defaultView;
  Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new win.Event('input', { bubbles: true }));
  await sleep(30);
};

test('the passbook balance is compared, and marking the cheque cleared reaches the sheet', () => inWorld(async w => {
  const d = await w.device({ page: react });
  assert.match(text(d, 'reconBook'), /86,000/);
  assert.match(text(d, 'reconExpected'), /90,000/);
  const sheet = JSON.stringify(w.sheet);
  await type(d, 'reconPassbook', '90,000');
  assert.match(text(d, 'reconResult'), /Reconciled/);
  await type(d, 'reconPassbook', '86000');
  assert.match(text(d, 'reconResult'), /4,000 less/);
  assert.equal(d.state.hasDirtyLocalChanges, false);
  assert.equal(JSON.stringify(w.sheet), sheet, 'comparing writes nothing');

  d.doc.querySelector('#reconUnpaidList [data-recon-action]').click();
  await sleep(30);
  assert.equal(d.doc.getElementById('chequeStatus').value, 'Cleared');
  assert.equal(d.doc.getElementById('chequeClearedDate').value, '2026-12-24');
  assert.equal(d.state.cheques[0].status, 'Pending', 'nothing changes before the user saves');
  d.doc.getElementById('chequeForm').dispatchEvent(new d.doc.defaultView.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(30);
  assert.match(text(d, 'reconResult'), /Reconciled/);
  assert.equal(await d.push(), 'ok');
  assert.equal(w.count('Cheques Issued', 'Cleared'), 2, 'the heading and the cheque');
}));

test('what was typed is still there after reopening, and is dropped with the local cache', () => inWorld(async w => {
  const d = await w.device({ page: react });
  await type(d, 'reconPassbook', '86000');
  const again = await w.device({ page: react, saved: d.doc.defaultView.localStorage.getItem('sass_bankbook_cashbook_2026_v7') });
  assert.equal(again.doc.getElementById('reconPassbook').value, '86000');
  again.doc.getElementById('btnClearAll').click();
  await sleep(30);
  again.doc.getElementById('btnClearAll').click();
  await sleep(30);
  assert.equal(again.doc.getElementById('reconPassbook').value, '');
}));
