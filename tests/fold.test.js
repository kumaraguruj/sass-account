// "Expand all" and "Collapse all", in the React app.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createWorld, loadPage, sleep } = require('./harness');

const react = loadPage(path.join(__dirname, '..', 'app', 'dist-test', 'index.html'));

// Twelve kinds of expense, so that the statement also has a "smaller categories" line.
const BANK = [['S No', 'Date', 'Particular', 'Purpose', 'Reference', 'Inward', 'Outward', 'Bank Balance'],
  ['', '01/04/2026', 'Opening Balance', '', '', '90000', '', '90000'],
  ['1', '14/12/2026', 'Cash Deposit (Street)', 'Contra Transfer', 'Street', '300', '', ''],
  ...Array.from({ length: 12 }, (_, i) => [String(i + 2), '15/12/2026', `Supplier ${i}`, `Kind ${i}`, '', '', String(100 + i), ''])];

/** Waits for the screen to catch up, so that a slow machine does not fail the test. */
async function until(check, what) {
  for (let i = 0; i < 250; i++) {
    if (check()) return;
    await sleep(20);
  }
  assert.fail(`Still waiting for: ${what}`);
}
async function onDevice(fn) {
  const world = createWorld({ today: '2026-12-24', tabs: { 'Bank Book': BANK } });
  try {
    const d = await world.device({ page: react });
    await until(() => d.doc.getElementById('foldAll') && folds(d, 'dashboard').length > 2 && folds(d, 'cheques').length > 1, 'the books');
    await fn(d);
  } finally { await sleep(50); world.close(); }
}
const click = (d, id) => d.doc.getElementById(id).click();
const go = async (d, view) => {
  d.doc.querySelector(`[data-nav="${view}"]`).click();
  await until(() => d.doc.getElementById(`view-${view}`).classList.contains('is-active'), view);
};
/** Whether each section of a screen is open. */
const folds = (d, view) => [
  ...[...d.doc.querySelectorAll(`#view-${view} details`)].map(x => x.open),
  ...[...d.doc.querySelectorAll(`#view-${view} button[aria-expanded]`)].map(x => x.getAttribute('aria-expanded') === 'true')
];

const allOpen = (d, view) => until(() => folds(d, view).every(Boolean), `every section of ${view} open`);
const allClosed = (d, view) => until(() => folds(d, view).every(open => !open), `every section of ${view} closed`);

test('one click opens every section of the screen, also those inside another section', () => onDevice(async d => {
  const before = folds(d, 'dashboard');
  assert.ok(before.every(open => !open));
  click(d, 'btnExpandAll');
  await until(() => folds(d, 'dashboard').length > before.length, 'the smaller categories');
  await allOpen(d, 'dashboard');
  click(d, 'btnCollapseAll');
  await until(() => folds(d, 'dashboard').length === before.length, 'the smaller categories to go');
  await allClosed(d, 'dashboard');
}));

test('each section still opens and closes by itself', () => onDevice(async d => {
  const pickTwo = () => {
    d.doc.querySelector('#iePayments button[aria-expanded]').click();
    d.doc.querySelector('#incomeExpenseSummary details summary').click();
  };
  pickTwo();
  await until(() => folds(d, 'dashboard').filter(Boolean).length === 2, 'two open sections');
  click(d, 'btnExpandAll');
  await allOpen(d, 'dashboard');
  pickTwo();
  await until(() => folds(d, 'dashboard').filter(open => !open).length === 2, 'two closed sections');
  click(d, 'btnExpandAll');
  await allOpen(d, 'dashboard');
}));

test('other screens keep their own sections, and nothing in the records changes', () => onDevice(async d => {
  const entries = JSON.stringify(d.state.entries);
  click(d, 'btnExpandAll');
  await allOpen(d, 'dashboard');
  assert.ok(folds(d, 'cheques').every(open => !open));
  await go(d, 'cheques');
  click(d, 'btnExpandAll');
  await allOpen(d, 'cheques');
  click(d, 'btnCollapseAll');
  await allClosed(d, 'cheques');
  assert.ok(folds(d, 'dashboard').every(Boolean));
  assert.equal(JSON.stringify(d.state.entries), entries);
  assert.equal(d.state.hasDirtyLocalChanges, false);
}));

test('the buttons are not shown on a screen without sections', () => onDevice(async d => {
  await go(d, 'bankbook');
  await until(() => !d.doc.getElementById('foldAll'), 'the buttons to go');
}));
