const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createWorld, gate, sleep } = require('./harness');

const AUTO_PUSH = 2200; // longer than the app's 1.5 s auto-push delay

function scenario(name, opts, fn) {
  if (typeof opts === 'function') { fn = opts; opts = {}; }
  test(name, async () => {
    const world = createWorld(opts);
    try { await fn(world); } finally { await sleep(50); world.close(); } // let the activity log append finish
  });
}
const once = (w, map) => Object.entries(map).forEach(([tab, names]) =>
  names.forEach(x => assert.equal(w.count(tab, x), 1, `${x} should be in ${tab} exactly once`)));

// ---- merge behaviour that must not regress (PR #10) ----------------------

scenario('adds from two devices are both kept', async w => {
  const a = await w.device(), b = await w.device();
  a.addCash('Flowers'); b.addCash('Auto');
  await a.push(); await b.push();
  once(w, { 'Cash Book': ['Flowers', 'Auto', 'Tea', 'Courier', 'Opening Balance'] });
});

scenario('a device whose pull failed does not erase newer rows', async w => {
  const a = await w.device(), b = await w.device();
  a.addBook('Kumar'); await a.push();
  b.before = async () => 429; await b.sync(false); b.before = async () => 0;
  b.addBook('Siva'); await b.push();
  once(w, { 'Street Collection': ['Ravi', 'Mani', 'Kumar', 'Siva'] });
});

scenario('a new device with no sync history keeps existing rows', async w => {
  const c = await w.device();
  c.state.bookCollections = []; c.state.syncBase = undefined;
  c.addBook('Hari', 'Special Book Collection'); await c.push();
  once(w, { 'Special Book Collection': ['Guru', 'Hari'], 'Street Collection': ['Ravi', 'Mani'] });
});

scenario('a delete reaches the sheet and the other device', async w => {
  const a = await w.device(), b = await w.device();
  a.deleteCash('Tea'); await a.push(); await b.sync(true);
  assert.equal(w.count('Cash Book', 'Tea'), 0);
  assert.equal(b.cash().map(e => e.particular).join(), 'Courier');
});

scenario('a wiped tab is restored from a device that has the rows', async w => {
  const a = await w.device();
  w.sheet['Street Collection'].splice(1);
  await a.sync(true);
  a.state.hasDirtyBookCollections = true; await a.push();
  once(w, { 'Street Collection': ['Ravi', 'Mani'] });
});

scenario('an edit replaces the row', async w => {
  const a = await w.device();
  a.state.bookCollections.find(b => b.responsible === 'Ravi').amount = 550;
  a.state.hasDirtyBookCollections = true; await a.push();
  once(w, { 'Street Collection': ['Ravi|550'] });
  assert.equal(w.count('Street Collection', 'Ravi'), 1);
});

scenario('a push that cannot read first writes nothing', async w => {
  const a = await w.device();
  a.addCash('Later');
  const before = JSON.stringify(w.sheet);
  a.before = async () => 429;
  assert.equal(await a.push(), 'retry');
  assert.equal(JSON.stringify(w.sheet), before);
  assert.equal(a.state.hasDirtyLocalChanges, true);
  a.before = async () => 0; await a.push();
  once(w, { 'Cash Book': ['Later'] });
});

// ---- two devices saving at the same moment -------------------------------

// Device B reads the sheet, then A saves, then B writes from its older read.
async function overlap(w, a, b, change) {
  const read = gate(), go = gate();
  b.after = async kind => { if (kind === 'read') { read.open(); await go.wait; } };
  const saving = b.push();
  await read.wait;
  await change();
  go.open(); await saving;
  b.after = async () => {};
}

for (const activityTab of [true, false]) {
  scenario(`same-moment saves keep both rows (activity tab ${activityTab ? 'exists' : 'missing'})`, { activityTab }, async w => {
    const a = await w.device(), b = await w.device();
    a.addCash('Row A'); b.addCash('Row B');
    if (activityTab) await overlap(w, a, b, () => a.push());
    else {
      // The tab is created by the first save after the update.
      a.addCash('First'); await a.push(); a.addCash('Second');
      await b.sync(true);
      await overlap(w, a, b, () => a.push());
    }
    await a.sync(true);
    assert.ok(a.cash().some(e => e.particular === 'Row A'), 'device A still shows its row');
    await sleep(AUTO_PUSH);
    await b.sync(true);
    once(w, { 'Cash Book': ['Row A', 'Row B', 'Tea', 'Courier'].concat(activityTab ? [] : ['First', 'Second']) });
    assert.ok(b.cash().some(e => e.particular === 'Row A'), 'device B receives it');
  });
}

scenario('several quick saves lost to one overlapping save are all restored', async w => {
  const a = await w.device(), b = await w.device();
  b.addCash('Row B');
  await overlap(w, a, b, async () => {
    a.addCash('Row A1'); await a.push();
    a.addCash('Row A2'); await a.push();
  });
  a.addCash('Row A3'); await a.push(); // detected by the next save, without a pull
  once(w, { 'Cash Book': ['Row A1', 'Row A2', 'Row A3', 'Row B', 'Tea'] });
});

scenario('an edit and a delete lost to an overlapping save are applied again', async w => {
  const a = await w.device(), b = await w.device();
  b.addCash('Row B');
  await overlap(w, a, b, async () => {
    a.cash().find(e => e.particular === 'Courier').amount = 230;
    a.deleteCash('Tea');
    await a.push();
  });
  await a.sync(true); await sleep(AUTO_PUSH);
  assert.equal(w.count('Cash Book', 'Tea'), 0);
  once(w, { 'Cash Book': ['Courier', 'Courier||230', 'Row B'] });
});

scenario('a row another device deletes on purpose stays deleted', async w => {
  const a = await w.device(), b = await w.device();
  a.addCash('Mistake'); await a.push();
  await b.sync(true);
  b.deleteCash('Mistake'); await b.push();
  await a.sync(true); await sleep(AUTO_PUSH);
  assert.equal(w.count('Cash Book', 'Mistake'), 0);
  assert.ok(!a.cash().some(e => e.particular === 'Mistake'));
});

scenario('clearing the Activity Log tab does not trigger a restore', async w => {
  const a = await w.device(), b = await w.device();
  a.addCash('Mistake'); await a.push(); await b.sync(true);
  b.deleteCash('Mistake'); await b.push();
  w.sheet['Activity Log'].length = 0;
  await a.sync(true); await sleep(AUTO_PUSH);
  assert.equal(w.count('Cash Book', 'Mistake'), 0);
});

scenario('clearing the local cache after a save never deletes sheet rows', async w => {
  const a = await w.device(), b = await w.device();
  b.addCash('Row B');
  await overlap(w, a, b, async () => { a.addCash('Row A'); await a.push(); });
  const clear = a.doc.getElementById('btnClearAll');
  clear.click(); await sleep(0); clear.click();
  assert.equal(a.state.entries.length, 0);
  await a.sync(false); await sleep(AUTO_PUSH);
  once(w, { 'Cash Book': ['Tea', 'Courier', 'Row B'] });
});

scenario('switching to another sheet does not copy the last save into it', async w => {
  const a = await w.device();
  a.addCash('Row A'); await a.push();
  a.state.sheetId = 'another-sheet';
  w.sheet['Cash Book'] = w.sheet['Cash Book'].filter(r => r[2] !== 'Row A');
  w.sheet['Activity Log'][0][9] = 'saves: sother1';
  await a.sync(true); await sleep(AUTO_PUSH);
  assert.equal(w.count('Cash Book', 'Row A'), 0);
});

scenario('a change made while a background pull is running is not lost', async w => {
  const a = await w.device();
  const read = gate(), go = gate();
  a.after = async kind => { if (kind === 'read') { read.open(); await go.wait; } };
  const pulling = a.sync(true);
  await read.wait;
  const printer = a.state.cheques.find(c => c.payee === 'Printer');
  a.doc.querySelector(`#chequesTableBody [data-chq-toggle="${printer.id}"]`).click();
  go.open(); await pulling;
  a.after = async () => {};
  assert.equal(a.state.cheques.find(c => c.payee === 'Printer').status, 'Cleared');
  assert.equal(a.state.hasDirtyLocalChanges, true);
});

// ---- row ids --------------------------------------------------------------

const unique = d => {
  const ids = [...d.state.entries, ...d.state.cheques, ...d.state.bookCollections].map(x => x.id);
  assert.equal(new Set(ids).size, ids.length, `duplicate ids: ${ids}`);
};

scenario('deleting one row after a merge deletes only that row', async w => {
  const a = await w.device(), b = await w.device();
  b.deleteCash('Tea'); b.addCash('New B'); await b.push();
  a.addCash('New A'); await a.push();
  unique(a);
  const id = a.cash().find(e => e.particular === 'New B').id;
  a.doc.querySelector(`#cashTableBody [data-entry-del="${id}"]`).click();
  await sleep(0); // React shows the dialog just after the click
  a.doc.getElementById('btnConfirmOk').click();
  await sleep(AUTO_PUSH);
  assert.equal(w.count('Cash Book', 'New B'), 0);
  once(w, { 'Cash Book': ['Courier', 'New A'] });
});

scenario('row ids survive a pull', async w => {
  const a = await w.device(), b = await w.device();
  const courier = a.cash().find(e => e.particular === 'Courier').id;
  b.deleteCash('Tea'); await b.push(); await a.sync(true);
  assert.equal(a.cash().find(e => e.particular === 'Courier').id, courier);
  unique(a);
});

scenario('an edit is kept when another device changed the row meanwhile', async w => {
  const a = await w.device(), b = await w.device();
  const courier = a.cash().find(e => e.particular === 'Courier');
  a.addCash('Row A');
  a.doc.querySelector(`#cashTableBody [data-entry-edit="${courier.id}"]`).click();
  b.cash().find(e => e.particular === 'Courier').amount = 240;
  b.state.hasDirtyLocalChanges = true; await b.push();
  await a.push(); // auto-save of Row A while the form is open
  a.doc.getElementById('entryAmount').value = '260';
  a.doc.getElementById('entryForm').dispatchEvent(new a.doc.defaultView.Event('submit', { cancelable: true, bubbles: true }));
  await sleep(AUTO_PUSH);
  once(w, { 'Cash Book': ['Courier||260'] });
});

scenario('same-day entries keep sheet order and new ones go last', async w => {
  const a = await w.device();
  const day = i => ({ id: '', date: '2026-12-19', book: 'Cash', type: 'OUTWARD', particular: `Item ${String(i).padStart(2, '0')}`, category: 'Misc', reference: '', amount: 1 });
  for (let i = 0; i < 45; i++) a.state.entries.push({ ...day(i), id: `x${i}` });
  a.state.hasDirtyLocalChanges = true; await a.push();
  const b = await w.device(); // reads the rows fresh
  b.state.entries.push({ ...day(99), id: 'e_1' });
  b.state.hasDirtyLocalChanges = true; await b.push();
  const items = w.sheet['Cash Book'].map(r => r[2]).filter(p => /^Item/.test(p));
  assert.deepEqual(items, [...Array(45).keys(), 99].map(i => `Item ${String(i).padStart(2, '0')}`));
});
