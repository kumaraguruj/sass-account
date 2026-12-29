// Closing a year into a copy of the sheet, and moving every device over to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createWorld, loadPage, sleep } = require('./harness');

const dist = (...p) => loadPage(path.join(__dirname, '..', 'app', 'dist-test', ...p));
const react = dist('index.html');
const preview = dist('preview', 'index.html');

const LIVE = '1kqwLsheL2bbLcn6992MHA99zqvoxv8JrdEbioJLScZw';
const COPY = 'copy-for-2027-28-000001';
const OTHER = 'some-other-sheet-000001';
const TODAY = '2027-04-02';
const BANK = [['S No', 'Date', 'Particular', 'Purpose', 'Reference', 'Inward', 'Outward', 'Bank Balance'],
  ['', '01/04/2026', 'Opening Balance', '', '', '1000', '', '1000'],
  ['1', '09/04/2026', 'Donor A', 'Seva & Offerings', '451', '5000.00', '', '6000'],
  ['2', '10/04/2026', 'Donor B', 'Seva & Offerings', '452', '200.00', '', '6200']];

const clone = v => JSON.parse(JSON.stringify(v));
const withoutLog = ({ 'Activity Log': _log, ...books }) => clone(books);
const count = (sheet, tab, text) => sheet[tab].filter(r => r.join('|').includes(text)).length;
const add = (d, particular, date, amount = 50) => {
  d.state.entries.push({ id: `t_${particular}`, date, book: 'Cash', type: 'OUTWARD', particular, category: 'Misc', reference: '', amount });
  d.state.hasDirtyLocalChanges = true;
};
const names = d => d.cash().map(e => e.particular).sort().join();

async function until(check, what) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await sleep(20);
  }
  assert.fail(`timed out: ${what}`);
}
/** Runs the closing step and answers its question. Resolves to the reason it stopped, or null. */
async function close(d, address = COPY, whileAsking = () => {}) {
  const done = d.openNewYear(address);
  const ok = () => d.doc.getElementById('btnConfirmOk');
  const reason = await Promise.race([done, until(ok, 'the question').then(() => undefined, () => undefined)]);
  if (reason !== undefined) return reason;
  await whileAsking();
  ok().click();
  return done;
}
async function clickSwitch(d) {
  const button = () => d.doc.getElementById('btnSwitchYear');
  await until(button, 'the notice about the closed year');
  button().click();
}

async function inWorld(opts, fn) {
  const world = createWorld({ today: TODAY, ...opts, tabs: { 'Bank Book': BANK, ...opts.tabs } });
  try { await fn(world); } finally { await sleep(50); world.close(); }
}
const copy = (w, id = COPY) => { w.others[id] = clone(w.sheet); };

for (const activityTab of [true, false]) {
  test(`opens the copy with the closing balances and leaves the old books alone (${activityTab ? 'with' : 'without'} an Activity Log)`, () => inWorld({ activityTab }, async w => {
    const d = await w.device({ page: react });
    copy(w);
    const before = withoutLog(w.sheet);
    assert.equal(await close(d, `https://docs.google.com/spreadsheets/d/${COPY}/edit#gid=0`), null);

    assert.deepEqual(withoutLog(w.sheet), before, 'the closed year keeps every row');
    assert.equal(d.state.sheetId, COPY);
    assert.deepEqual([d.state.openingBank, d.state.openingCash, d.state.booksStart], [6200, 675, '2027-04-01']);
    assert.deepEqual([d.state.entries.length, d.state.bookCollections.length], [0, 0]);
    assert.equal(d.state.cheques.map(c => c.chequeNumber).join(), '649582', 'only the pending cheque comes along');

    add(d, 'First tea', '2027-04-02');
    assert.equal(await d.push(), 'ok');
    assert.equal(count(w.others[COPY], 'Cash Book', 'First tea'), 1);
    assert.equal(count(w.others[COPY], 'Cash Book', 'Opening Balance'), 1);
    assert.equal(count(w.others[COPY], 'Cash Book', 'Courier'), 0);
    assert.deepEqual(withoutLog(w.sheet), before);
  }));
}

test('never writes to a sheet that is not an untouched copy', () => inWorld({}, async w => {
  const d = await w.device({ page: react });
  w.others[OTHER] = clone(w.sheet);
  w.others[OTHER]['Cash Book'].push(['3', '28/05/2026', 'Someone else', '5', '']);
  const all = () => JSON.stringify([w.sheet, w.others]);
  const before = all();
  let writes = 0;
  d.before = async kind => { if (kind === 'write') writes++; return 0; };
  for (const [address, why] of [[LIVE, /sheet you are closing/], [OTHER, /not match/], ['', /Paste the address/], ['https://example.com', /Paste the address/]]) {
    assert.match(await close(d, address), why);
  }
  assert.equal(all(), before);
  assert.equal(writes, 0);
  assert.equal(d.state.sheetId, LIVE);
}));

test('refuses when the copy is changed while the question is open', () => inWorld({}, async w => {
  const d = await w.device({ page: react });
  copy(w);
  const reason = await close(d, COPY, () => { w.others[COPY]['Cash Book'].push(['3', '28/05/2026', 'Late', '5', '']); });
  assert.match(reason, /not match/);
  assert.equal(count(w.others[COPY], 'Cash Book', 'Late'), 1);
  assert.equal(count(w.others[COPY], 'Cash Book', 'Courier'), 1);
}));

test('refuses before the year is over', () => inWorld({ today: '2027-03-31' }, async w => {
  const d = await w.device({ page: react });
  copy(w);
  const before = JSON.stringify(w.others);
  assert.match(await close(d), /31 March 2027/);
  assert.equal(JSON.stringify(w.others), before);
}));

test('a failed write leaves this device on the old sheet, and trying again works', () => inWorld({}, async w => {
  const d = await w.device({ page: react });
  copy(w);
  d.before = async kind => (kind === 'write' ? 500 : 0);
  assert.ok(await close(d));
  assert.equal(d.state.sheetId, LIVE);
  assert.equal(count(w.others[COPY], 'Cash Book', 'Courier'), 1);
  d.before = async () => 0;
  assert.equal(await close(d), null);
  assert.equal(d.state.sheetId, COPY);
}));

test('a device left on the old sheet takes each unsaved entry to its own year', () => inWorld({}, async w => {
  const a = await w.device({ page: react }), b = await w.device({ page: react });
  copy(w);
  assert.equal(await close(a), null);

  add(b, 'March bill', '2027-03-30');
  add(b, 'April bill', '2027-04-01');
  const closed = JSON.stringify(withoutLog(w.sheet));
  assert.equal(await b.push(), 'error', 'an April entry must not go into the closed year');
  assert.equal(JSON.stringify(withoutLog(w.sheet)), closed);
  assert.equal(names(b), 'April bill,Courier,March bill,Tea', 'nothing is lost');

  await clickSwitch(b);
  await until(() => b.state.sheetId === COPY && !b.state.hasDirtyLocalChanges, 'the switch and the save');
  assert.equal(count(w.sheet, 'Cash Book', 'March bill'), 1);
  assert.equal(count(w.sheet, 'Cash Book', 'April bill'), 0);
  assert.equal(count(w.others[COPY], 'Cash Book', 'April bill'), 1);
  for (const old of ['March bill', 'Courier', 'Tea']) assert.equal(count(w.others[COPY], 'Cash Book', old), 0, old);
  assert.equal(names(b), 'April bill');
  assert.equal(b.state.openingCash, 675);
  assert.equal(b.doc.getElementById('validationNotice'), null, 'another year is not a change to check');
}));

test('a switch that cannot save the old year keeps everything on the device', () => inWorld({}, async w => {
  const a = await w.device({ page: react }), b = await w.device({ page: react });
  copy(w);
  await close(a);
  add(b, 'March bill', '2027-03-30');
  add(b, 'April bill', '2027-04-01');
  await b.push(); // finds out that the year is closed
  b.before = async kind => (kind === 'write' ? 500 : 0);
  await clickSwitch(b);
  await until(() => b.doc.getElementById('yearSwitchStopped'), 'the explanation');
  assert.equal(b.state.sheetId, LIVE);
  assert.equal(names(b), 'April bill,Courier,March bill,Tea');
  assert.equal(b.state.heldForNextYear, undefined);
}));

test('entries held for the next year come back when the page is closed during the switch', () => inWorld({}, async w => {
  const held = { entries: [{ id: 'h', date: '2027-04-01', book: 'Cash', type: 'OUTWARD', particular: 'April bill', category: 'Misc', reference: '', amount: 5 }], cheques: [], bookCollections: [], deleted: {} };
  const first = await w.device({ page: react });
  const again = await w.device({ page: react, saved: JSON.stringify({ ...first.state, heldForNextYear: held }) });
  assert.equal(names(again), 'April bill,Courier,Tea');
  assert.equal(again.state.hasDirtyLocalChanges, true);
}));

test('a correction to the closed year updates only the opening balances of the next', () => inWorld({}, async w => {
  const a = await w.device({ page: react }), b = await w.device({ page: react });
  copy(w);
  await close(a);
  add(a, 'New year tea', '2027-04-02');
  await a.push();

  add(b, 'Forgotten bill', '2027-03-31', 75);
  assert.equal(await b.push(), 'ok', 'the closed year still accepts its own entries');
  assert.equal(await close(b), null);
  await a.sync(true);
  assert.deepEqual([a.state.openingBank, a.state.openingCash], [6200, 600]);
  assert.equal(names(a), 'New year tea');
  assert.equal(count(w.others[COPY], 'Cash Book', 'Opening Balance'), 1);
}));

test('the preview sets up a copy without changing the live sheet', () => inWorld({ today: '2026-12-23' }, async w => {
  const d = await w.device({ page: preview, tokenKey: 'next_sass_oauth_token_2026_v1' });
  copy(w);
  const before = JSON.stringify(w.sheet);
  assert.equal(await close(d), null);
  assert.equal(JSON.stringify(w.sheet), before);
  assert.equal(d.state.sheetId, COPY);
  assert.equal(d.state.openingCash, 675);
  assert.match(await close(d, LIVE), /can never be emptied|live sheet/);
  assert.equal(JSON.stringify(w.sheet), before);
}));
