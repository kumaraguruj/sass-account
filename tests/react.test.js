// The React app next to the original one. While people move over, devices with
// either version share one sheet, so both must read and write it alike.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createWorld, loadPage, sleep } = require('./harness');

const legacy = loadPage(path.join(__dirname, '..', 'index.html'));
const react = loadPage(path.join(__dirname, '..', 'app', 'dist-test', 'index.html'));
const preview = loadPage(path.join(__dirname, '..', 'app', 'dist-test', 'preview', 'index.html'));

async function inWorld(opts, fn) {
  const world = createWorld(opts);
  try { await fn(world); } finally { await sleep(50); world.close(); }
}

// Rows as people really type them: title rows, odd dates, missing cells.
const MESSY = {
  'Bank Book': [['Sri Ayyappa Seva', '', '', ''], [], ['S No', 'Date', 'Particular', 'Purpose', 'Reference', 'Inward', 'Outward', 'Bank Balance'],
    ['', '', 'Opening Balance', '', '', '12,500.50', '', '12500.50'],
    ['1', '1/4/26', 'Donor "A"', '', '', '₹5,000', '', ''],
    ['2', '2026-04-02', 'NEFT to Kumar', 'Books', 'UTR 88', '', '1,200.75', ''],
    ['3', '05-Apr-2026', 'Rent, hall', 'Rent', '77', '', '(300)', ''],
    ['', '', '', '', '', '', '', ''], ['4', '', 'No date', 'Misc', '', '10', '', ''],
    ['', '', 'Total', '', '', '5010', '1500.75', '']],
  'Cash Book': [['S No', 'Date', 'Particular', 'Inward', 'Outward', 'Current Balance'],
    ['1', '26.05.2026', 'Tea', '', '100', ''], ['2', '27/05/2026', 'கோவில்', '225.00', '', ''], ['3', '27/05/2026', 'Both', '10', '20', '']],
  'Cheques Issued': [['Issued Date', 'Cheque Number', 'Cheque Name', 'Purpose', 'Amount', 'Cleared Date', 'Status'],
    ['21/10/2026', '649581', 'Self', '', '12,135', '02/12/2026', ''], ['', 'NEFT991', 'Kumar', 'Books', '50', '', 'pending'], ['22/10/2026', '', 'Printer', '', '9', '', 'CLEARED']],
  'Street Collection': [['Street'], ['Date', 'Book No', 'Responsible', 'Total Amount', 'Street Names'], ['01/12/2026', '1', 'Ravi', '500', 'North'], ['', '2', '', '', ''], ['', '12A', 'Mani', '1,700', '']],
  'Special Book Collection': [['Book Number', 'Date', 'Responsible', 'Total Amount'], ['Book #3', '2026-12-01', 'Guru', '1000'], ['', '', 'Total', '1000']]
};

const withoutIds = list => list.map(({ id: _id, ...rest }) => rest);
const records = d => JSON.parse(JSON.stringify({
  entries: withoutIds(d.state.entries), cheques: withoutIds(d.state.cheques), bookCollections: withoutIds(d.state.bookCollections),
  openingBank: d.state.openingBank, openingCash: d.state.openingCash, syncBase: d.state.syncBase
}));

for (const [name, tabs] of Object.entries({ usual: {}, messy: MESSY })) {
  test(`reads and writes the ${name} sheet exactly as the original app does`, async () => {
    const run = page => {
      let result;
      return inWorld({ tabs }, async w => {
        const d = await w.device({ page });
        const read = records(d);
        d.addCash('Added'); d.addBook('Zed');
        assert.equal(await d.push(), 'ok');
        const { 'Activity Log': _log, ...sheet } = w.sheet;
        result = JSON.parse(JSON.stringify({ read, sheet, after: records(d) }));
      }).then(() => result);
    };
    const [a, b] = await Promise.all([run(legacy), run(react)]);
    assert.ok(a.read.entries.length > 0);
    assert.deepEqual(b, a);
  });
}

test('devices on the original and the React app keep each other\'s changes', () => inWorld({}, async w => {
  const old = await w.device({ page: legacy }), next = await w.device({ page: react });
  old.addCash('From old'); next.addCash('From new');
  await old.push(); await next.push();
  next.deleteCash('Tea'); await next.push();
  await old.sync(true);
  assert.equal(w.count('Cash Book', 'From old'), 1);
  assert.equal(w.count('Cash Book', 'From new'), 1);
  assert.equal(w.count('Cash Book', 'Tea'), 0);
  assert.equal(old.cash().map(e => e.particular).sort().join(), 'Courier,From new,From old');
}));

test('the React app takes over a device with unsaved changes without duplicating rows', () => inWorld({}, async w => {
  const old = await w.device({ page: legacy });
  await old.push(); // the first save tidies dates and amounts
  const before = JSON.stringify(w.sheet['Bank Book']);
  old.addCash('Unsaved');
  const next = await w.device({ page: react, saved: JSON.stringify(old.state) });
  assert.equal(next.state.hasDirtyLocalChanges, true);
  assert.deepEqual(records(next), records(old));
  assert.equal(await next.push(), 'ok');
  assert.equal(JSON.stringify(w.sheet['Bank Book']), before);
  for (const x of ['Opening Balance', 'Tea', 'Courier', 'Unsaved']) assert.equal(w.count('Cash Book', x), 1, x);
}));

test('going back to the original app keeps entries, saved or not, made in the React app', () => inWorld({}, async w => {
  const next = await w.device({ page: react });
  next.addCash('Saved in new'); await next.push();
  next.addCash('Unsaved in new');
  const old = await w.device({ page: legacy, saved: JSON.stringify(next.state) });
  assert.equal(old.state.hasDirtyLocalChanges, true);
  assert.equal(await old.push(), 'ok');
  for (const x of ['Opening Balance', 'Tea', 'Courier', 'Saved in new', 'Unsaved in new']) assert.equal(w.count('Cash Book', x), 1, x);
}));

for (const [from, to, way] of [[legacy, react, 'to the React app'], [react, legacy, 'back to the original app']]) {
  test(`a delete, not yet saved, moves over ${way}`, () => inWorld({}, async w => {
    const a = await w.device({ page: from });
    a.deleteCash('Tea');
    const b = await w.device({ page: to, saved: JSON.stringify(a.state) });
    assert.equal(await b.push(), 'ok');
    assert.equal(w.count('Cash Book', 'Tea'), 0);
    assert.equal(w.count('Cash Book', 'Courier'), 1);
  }));
}

test('the preview reads the live sheet but never writes to it', () => inWorld({}, async w => {
  const d = await w.device({ page: preview, tokenKey: 'next_sass_oauth_token_2026_v1' });
  assert.ok(d.cash().length > 0, 'it reads');
  let writes = 0;
  d.before = async kind => { if (kind === 'write') writes++; return 0; };
  const before = JSON.stringify(w.sheet);
  d.addCash('Trial');
  assert.equal(await d.push(), 'error');
  assert.equal(writes, 0);
  assert.equal(JSON.stringify(w.sheet), before);
  const keys = Object.keys(d.doc.defaultView.localStorage);
  assert.ok(keys.length && keys.every(k => k.startsWith('next_')), `keys: ${keys}`);

  d.state.sheetId = 'a-copy';
  assert.equal(await d.push(), 'ok');
  assert.equal(w.count('Cash Book', 'Trial'), 1);
}));

test('First and Last jump to the ends of a book and turn off there', () => inWorld({}, async w => {
  const entries = Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, date: '2026-05-01', book: 'Cash', type: 'INWARD', particular: `Row ${i + 1}`, category: 'Misc', reference: '', amount: 1 }));
  for (let i = 0; i < 60; i++) entries.push({ ...entries[i], id: `b${i}`, book: 'Bank' });
  const d = await w.device({ page: react, signedIn: false, saved: JSON.stringify({ entries, cheques: [], bookCollections: [], openingBank: 0, openingCash: 0, hasDirtyLocalChanges: true }) });
  for (const book of ['bank', 'cash']) {
    const el = name => d.doc.getElementById(`${book}${name}`);
    const click = async name => { el(name).click(); await sleep(20); };
    const off = () => ['FirstPage', 'PrevPage', 'NextPage', 'LastPage'].map(n => el(n).disabled).join();
    assert.equal(el('PageLabel').textContent, 'Page 1 of 3');
    assert.equal(off(), 'true,true,false,false');
    await click('LastPage');
    assert.equal(el('PageLabel').textContent, 'Page 3 of 3');
    assert.match(el('PageInfo').textContent, /51–60 of 60/);
    assert.equal(off(), 'false,false,true,true');
    await click('PrevPage');
    assert.equal(off(), 'false,false,false,false');
    await click('FirstPage');
    assert.match(el('PageInfo').textContent, /1–25 of 60/);
    assert.equal(off(), 'true,true,false,false');
  }
}));
