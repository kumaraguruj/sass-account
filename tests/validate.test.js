// Every change to the records runs the Predictive Hub's checks, wherever it comes from.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createWorld, loadPage, sleep } = require('./harness');

const react = loadPage(path.join(__dirname, '..', 'app', 'dist-test', 'index.html'));

async function inWorld(fn) {
  const world = createWorld({ today: '2026-12-24' });
  try { await fn(world, await world.device({ page: react })); } finally { await sleep(50); world.close(); }
}
const text = (d, id) => d.doc.getElementById(id)?.textContent ?? '';
const notice = d => text(d, 'validationNotice');
const click = async el => { el.click(); await sleep(40); };
const submit = async (d, id) => {
  d.doc.getElementById(id).dispatchEvent(new d.doc.defaultView.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(40);
};
const fill = (d, values) => Object.entries(values).forEach(([id, v]) => { d.doc.getElementById(id).value = v; });
const addEntry = async (d, values) => {
  if (!d.doc.getElementById('entryForm')) await click(d.doc.getElementById('btnNewEntry'));
  fill(d, { entryDate: '2026-12-20', ...values });
  await submit(d, 'entryForm');
};
const DEPOSIT = { entryBook: 'Bank', entryType: 'INWARD', entryAmount: '300', entryParticular: 'Cash Deposit (Street)', entryCategory: 'Contra Transfer', entryRef: 'Street' };

test('loading the books says nothing', () => inWorld(async (w, d) => {
  assert.ok(d.state.entries.length > 0);
  assert.equal(notice(d), '');
}));

test('an added entry is checked at once, and the suggestion in the form solves it', () => inWorld(async (w, d) => {
  await addEntry(d, DEPOSIT);
  assert.match(notice(d), /^Your change needs a look.*Transfers in only one book/);
  assert.match(text(d, 'formValidation'), /Transfers in only one book/);

  await click(d.doc.querySelector('#formValidation [data-notice-fix]'));
  assert.equal(d.doc.getElementById('entryBook').value, 'Cash', 'the form shows the suggestion, not the last entry');
  assert.equal(d.doc.getElementById('entryAmount').value, '300');
  await submit(d, 'entryForm');
  assert.equal(notice(d), '');
  assert.match(text(d, 'toastContainer'), /Predictive Hub: 1 solved/);
}));

test('a sound entry is confirmed, and leaves earlier news standing', () => inWorld(async (w, d) => {
  const sound = { entryBook: 'Bank', entryType: 'INWARD', entryAmount: '51', entryParticular: 'Donor C', entryCategory: 'Seva & Offerings', entryRef: '900' };
  await addEntry(d, sound);
  assert.equal(notice(d), '');
  assert.match(text(d, 'toastContainer'), /checked, no new problems/);
  await addEntry(d, DEPOSIT);
  await addEntry(d, { ...sound, entryParticular: 'Donor D', entryRef: '901' });
  assert.match(notice(d), /Transfers in only one book/);
  await click(d.doc.querySelector('#validationNotice [data-notice-close]'));
  assert.equal(notice(d), '');
}));

test('an edit and a delete are checked too', () => inWorld(async (w, d) => {
  const tea = d.cash().find(e => e.particular === 'Tea');
  await click(d.doc.querySelector(`[data-entry-edit="${tea.id}"]`));
  fill(d, { entryAmount: '5000' });
  await submit(d, 'entryForm');
  assert.match(notice(d), /Balance below zero/);

  await click(d.doc.querySelector(`[data-entry-del="${tea.id}"]`));
  await click(d.doc.getElementById('btnConfirmOk'));
  assert.equal(notice(d), '', 'the balance is right again');

  await click(d.doc.querySelector('#validationNotice [data-notice-close]') ?? d.doc.body);
  await click(d.doc.getElementById('btnContraTransfer'));
  fill(d, { contraDate: '2026-12-20', contraAmount: '40' });
  await submit(d, 'contraForm');
  assert.equal(notice(d), '', 'a transfer in both books is sound');
  const half = d.cash().find(e => e.particular.startsWith('Bank Withdrawal'));
  await click(d.doc.querySelector(`[data-entry-del="${half.id}"]`));
  await click(d.doc.getElementById('btnConfirmOk'));
  assert.match(notice(d), /Transfers in only one book/);
}));

test('changes to a cheque are checked', () => inWorld(async (w, d) => {
  const pending = d.state.cheques.find(c => c.status === 'Pending');
  await click(d.doc.querySelector(`[data-chq-toggle="${pending.id}"], [data-cheque-toggle="${pending.id}"]`));
  assert.match(notice(d), /Cleared cheques missing from BankBook/);
}));

test('a change from another device is checked when it arrives, once', () => inWorld(async (w, d) => {
  w.sheet['Bank Book'].push(['3', '20/12/2026', 'Cash Deposit (Street)', 'Contra Transfer', 'Street', '300', '', '']);
  await d.sync(true);
  await sleep(40);
  assert.match(notice(d), /^New data from the sheet needs a look/);
  await click(d.doc.querySelector('#validationNotice [data-notice-close]'));
  await d.sync(true);
  await sleep(40);
  assert.equal(notice(d), '', 'the same rows, read again, are no news');
}));

test('saving to the sheet does not repeat the news', () => inWorld(async (w, d) => {
  await addEntry(d, DEPOSIT);
  await click(d.doc.querySelector('#validationNotice [data-notice-close]'));
  assert.equal(await d.push(), 'ok');
  await d.sync(true);
  await sleep(40);
  assert.equal(notice(d), '');
  assert.equal(w.count('Bank Book', 'Cash Deposit (Street)'), 1);
}));

test('See in the Hub opens the hub and shows when it last checked', () => inWorld(async (w, d) => {
  await addEntry(d, DEPOSIT);
  await click(d.doc.querySelector('#formValidation [data-notice-hub]'));
  assert.equal(d.doc.getElementById('entryModal'), null);
  assert.ok(d.doc.getElementById('view-hub').classList.contains('is-active'));
  assert.match(text(d, 'hubCheckedAt'), /Last change checked at/);
  assert.ok(d.doc.querySelector('[data-hub-check="missingTransfer"] [data-hub-item]'));
}));
