// The expense projection and its report, in the React app.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createWorld, loadPage, sleep } = require('./harness');

const dist = (...p) => loadPage(path.join(__dirname, '..', 'app', 'dist-test', ...p));
const react = dist('index.html');
const preview = dist('preview', 'index.html');

const TAB = 'Expense Projection';
const COPY = 'copy-for-2027-28-000001';
const clone = v => JSON.parse(JSON.stringify(v));
const BANK = [['S No', 'Date', 'Particular', 'Purpose', 'Reference', 'Inward', 'Outward', 'Bank Balance'],
  ['', '01/04/2026', 'Opening Balance', '', '', '90000', '', '90000'],
  ['1', '15/12/2026', 'Tent supplier', 'Pandal', '100001', '', '4000', ''],
  ['2', '16/12/2026', 'Stage hire', 'General', '100002', '', '700', '']];
const OWN = [['', 'Expense Detail', '2025 Expected Amount', 'Payment'], ['1', 'Pandal', '3000', '3500'], ['2', 'Flower', '800', '']];

async function inWorld(opts, fn) {
  const world = createWorld({ today: '2026-12-29', ...opts, tabs: { 'Bank Book': BANK, Projections: OWN, ...opts.tabs } });
  try { await fn(world); } finally { await sleep(50); world.close(); }
}
const $ = (d, id) => d.doc.getElementById(id);
const text = (d, id) => $(d, id)?.textContent ?? '';
/** The screen follows reads and writes that take longer on a busy computer, so tests wait for what they expect. */
async function until(check, what) {
  for (let i = 0; i < 500; i++) {
    if (check()) return;
    await sleep(20);
  }
  assert.fail(`timed out: ${what}`);
}
const click = async (d, id) => {
  await until(() => $(d, id) && !$(d, id).disabled, id);
  $(d, id).click();
  await sleep(30);
};
/** Saves the form and waits until the report has taken its place. */
const save = async d => {
  await click(d, 'btnProjectionSave');
  await until(() => $(d, 'projectionReport'), 'the report after saving');
};
const set = async (d, el, value) => {
  const win = d.doc.defaultView;
  const proto = el.tagName === 'SELECT' ? win.HTMLSelectElement : win.HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new win.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  await sleep(60);
};
const field = (d, i, name) => d.doc.querySelector(`[data-projection-line="${i}"] [data-field="${name}"]`);
const row = (d, name) => d.doc.querySelector(`[data-projection-row="${name}"]`)?.textContent ?? '';
const saved = w => (w.sheet[TAB] ?? []).map(r => r.join('|'));

test('starts from the list in the sheet, saves to its own tab, and reports against the books', () => inWorld({}, async w => {
  const d = await w.device({ page: react });
  const books = clone(w.sheet);
  await click(d, 'btnProjectionOwn');
  assert.deepEqual([0, 1].map(i => field(d, i, 'amount').value), ['3500', '800']);
  await set(d, field(d, 0, 'amount'), '3,000');
  assert.match(text(d, 'projectionDraftTotal'), /3,800/);
  assert.equal(w.sheet[TAB], undefined, 'nothing is written before saving');
  await save(d);
  assert.deepEqual(saved(w), ['Expense|Projected|Last year projected|Last year paid|Also counts|Year: 2026-27', 'Pandal|3000|3000|3500', 'Flower|800|800']);
  const { [TAB]: _tab, ...rest } = w.sheet;
  assert.deepEqual(rest, books, 'no other tab changes, the user\'s own list included');

  // 4000 pandal + 700 stage + 100 tea + 225 courier
  assert.match(text(d, 'projectionSpent'), /5,025/);
  assert.match(text(d, 'projectionLeft'), /1,225/);
  assert.match(row(d, 'Pandal'), /1,000 over/);
  assert.match(text(d, 'projectionOthersTitle'), /1,025/);

  await set(d, d.doc.querySelector('#projectionOthers [data-projection-move]'), '0');
  await until(() => /1,700 over/.test(row(d, 'Pandal')), 'the payment under Pandal');
  assert.match(saved(w)[1], /Stage hire/);

  const other = await w.device({ page: react });
  await until(() => /1,700 over/.test(row(other, 'Pandal')), 'the same on another device');
}));

test('asks before replacing a change made on another device', () => inWorld({}, async w => {
  const a = await w.device({ page: react });
  await click(a, 'btnProjectionOwn');
  await save(a);
  const b = await w.device({ page: react });
  for (const [d, amount] of [[a, '10'], [b, '20']]) {
    await click(d, 'btnProjectionEdit');
    await set(d, field(d, 1, 'amount'), amount);
  }
  await save(a);
  await click(b, 'btnProjectionSave');
  await until(() => $(b, 'btnConfirmOk'), 'the question');
  assert.match(saved(w)[2], /Flower\|10/);
  await click(b, 'btnConfirmOk');
  await until(() => /Flower\|20/.test(saved(w)[2]), 'the replaced projection');
}));

test('unsaved typing survives a reload, and a bad list is not saved', () => inWorld({}, async w => {
  const d = await w.device({ page: react });
  await click(d, 'btnProjectionEmpty');
  await set(d, field(d, 0, 'amount'), '500');
  await click(d, 'btnProjectionSave');
  assert.match(text(d, 'projectionProblem'), /name/);
  assert.equal(w.sheet[TAB], undefined);
  const again = await w.device({ page: react, storage: Object.entries({ ...d.doc.defaultView.localStorage }) });
  assert.equal(field(again, 0, 'amount').value, '500');
}));

test('leaves a rearranged tab alone', () => inWorld({ tabs: { [TAB]: [['My notes'], ['Pandal', '5']] } }, async w => {
  const d = await w.device({ page: react });
  await until(() => $(d, 'projectionUnreadable'), 'the explanation');
  assert.deepEqual(saved(w), ['My notes', 'Pandal|5']);
}));

test('the preview never writes a projection to the live sheet', () => inWorld({}, async w => {
  const d = await w.device({ page: preview, tokenKey: 'next_sass_oauth_token_2026_v1' });
  await click(d, 'btnProjectionOwn');
  await click(d, 'btnProjectionSave');
  assert.equal(w.sheet[TAB], undefined);
  assert.ok($(d, 'projectionForm'), 'the typed list stays');
}));

test('closing the year carries the list over with what was projected and paid', () => inWorld({ today: '2027-04-02' }, async w => {
  const d = await w.device({ page: react });
  await click(d, 'btnProjectionOwn');
  await save(d);
  const old = saved(w);
  w.others[COPY] = clone(w.sheet);
  const done = d.openNewYear(COPY);
  await click(d, 'btnConfirmOk');
  assert.equal(await done, null);
  assert.deepEqual(w.others[COPY][TAB].map(r => r.join('|')), ['Expense|Projected|Last year projected|Last year paid|Also counts|Year: 2027-28', 'Pandal||3500|4000', 'Flower||800|0']);
  assert.deepEqual(saved(w), old, 'the closed year keeps its projection');
  await click(d, 'btnProjectionEarlier');
  assert.equal(field(d, 0, 'amount').value, '');
  assert.match($(d, 'projectionForm').textContent, /paid ₹4,000/);
}));
