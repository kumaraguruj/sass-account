// The Predictive Hub from finding to saved correction, in the React app.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createWorld, loadPage, sleep } = require('./harness');

const react = loadPage(path.join(__dirname, '..', 'app', 'dist-test', 'index.html'));

async function inWorld(opts, fn) {
  const world = createWorld({ today: '2026-12-24', ...opts });
  try { await fn(world); } finally { await sleep(50); world.close(); }
}
const BANK = [['S No', 'Date', 'Particular', 'Purpose', 'Reference', 'Inward', 'Outward', 'Bank Balance'],
  ['', '01/04/2026', 'Opening Balance', '', '', '90000', '', '90000'],
  ['1', '21/10/2026', 'Self', 'Recurring', '649581', '', '12135', ''],
  ['2', '14/12/2026', 'Cash Deposit (Street)', 'Contra Transfer', 'Street', '300', '', ''],
  ['3', '15/12/2026', 'Hall owner', 'Rent', '649583', '', '4000', '']];

const items = (d, check) => [...d.doc.querySelectorAll(`[data-hub-check="${check}"] [data-hub-item]`)];
const click = async el => { el.click(); await sleep(30); };
const submit = async (d, id) => {
  d.doc.getElementById(id).dispatchEvent(new d.doc.defaultView.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(30);
};

test('a suggested entry is filled in, saved only by the user, and reaches the sheet once', () => inWorld({ tabs: { 'Bank Book': BANK } }, async w => {
  const d = await w.device({ page: react });
  await click(d.doc.querySelector('[data-nav="hub"]'));
  assert.ok(d.doc.getElementById('view-hub').classList.contains('is-active'));
  const count = () => Number.parseInt(d.doc.getElementById('hubCount')?.textContent ?? '0', 10);
  const before = count();
  assert.equal(items(d, 'missingTransfer').length, 1);

  const cash = d.cash().length;
  await click(items(d, 'missingTransfer')[0].querySelector('[data-hub-fix]'));
  assert.ok(d.doc.getElementById('suggestionNote'));
  assert.equal(d.doc.getElementById('entryBook').value, 'Cash');
  assert.equal(d.doc.getElementById('entryAmount').value, '300');
  assert.equal(d.cash().length, cash, 'nothing is added before the user saves');

  await submit(d, 'entryForm');
  assert.equal(d.doc.getElementById('entryModal'), null);
  assert.equal(items(d, 'missingTransfer').length, 0);
  assert.equal(count(), before - 1);
  assert.equal(await d.push(), 'ok');
  assert.equal(w.count('Cash Book', 'Cash Deposit to Bank (Street)'), 1);
}));

test('a cheque that only BankBook has can be added to the tracker', () => inWorld({ tabs: { 'Bank Book': BANK } }, async w => {
  const d = await w.device({ page: react });
  await click(items(d, 'chequeNotTracked')[0].querySelector('[data-hub-fix]'));
  await submit(d, 'chequeForm');
  assert.equal(items(d, 'chequeNotTracked').length, 0);
  const added = d.state.cheques.find(c => c.chequeNumber === '649583');
  assert.deepEqual([added.payee, added.amount, added.status, added.clearedDate], ['Hall owner', 4000, 'Cleared', '2026-12-15']);
}));

test('a hidden finding stays hidden after the sheet is read again, and can be brought back', () => inWorld({ tabs: { 'Bank Book': BANK } }, async w => {
  const d = await w.device({ page: react });
  await click(items(d, 'missingTransfer')[0].querySelector('[data-hub-hide]'));
  assert.equal(items(d, 'missingTransfer').length, 0);
  await d.sync(true);
  await sleep(30);
  assert.equal(items(d, 'missingTransfer').length, 0);
  assert.equal(d.doc.querySelector('[data-hub-passed="missingTransfer"]'), null, 'a hidden finding is not a pass');
  await click(d.doc.querySelector('[data-hub-show]'));
  assert.equal(items(d, 'missingTransfer').length, 1);
}));

test('looking at the hub changes nothing', () => inWorld({ tabs: { 'Bank Book': BANK } }, async w => {
  const d = await w.device({ page: react });
  const sheet = JSON.stringify(w.sheet), entries = JSON.stringify(d.state.entries);
  await click(d.doc.querySelector('[data-nav="hub"]'));
  assert.equal(JSON.stringify(w.sheet), sheet);
  assert.equal(JSON.stringify(d.state.entries), entries);
  assert.equal(d.state.hasDirtyLocalChanges, false);
}));
