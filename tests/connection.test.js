// Losing the connection to Google Sheets, and getting it back, in the React app.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createWorld, loadPage, sleep } = require('./harness');

const react = loadPage(path.join(__dirname, '..', 'app', 'dist-test', 'index.html'));
const AUTO_PUSH = 2200; // longer than the app's 1.5 s auto-push delay
const HOUR = 3600e3;

function scenario(name, fn) {
  test(name, async () => {
    const w = createWorld();
    try { await fn(w, await w.device({ page: react })); } finally { await sleep(50); w.close(); }
  });
}

const win = d => d.doc.defaultView;
const fire = (d, type) => win(d).dispatchEvent(new (win(d).Event)(type));
const click = (d, selector) => d.doc.querySelector(selector).click();
/** The alert on screen, or '' when there is none. */
const alertText = async d => { await sleep(30); return d.doc.getElementById('connectionAlert')?.textContent ?? ''; };
// Safari's wording: the app must not depend on what a browser calls it.
const goOffline = d => { d.before = async () => { throw new TypeError('Load failed'); }; };
const goOnline = d => { d.before = async () => 0; };
const passTime = (d, ms) => { const { Date: D } = win(d), now = D.now; D.now = () => now() + ms; };

/** Google's sign-in script. `answers` are given one per popup; the last one repeats. */
function fakeGoogle(d, ...answers) {
  const google = { popups: 0 };
  win(d).google = { accounts: { oauth2: { initTokenClient: config => ({
    requestAccessToken() {
      const answer = answers[Math.min(google.popups++, answers.length - 1)];
      setTimeout(() => (answer === 'ok' ? config.callback({ access_token: `tok${google.popups}`, expires_in: 3600 }) : config.error_callback?.({ type: answer })), 5);
    }
  }) } } };
  return google;
}

scenario('no alert while connected', async (w, d) => {
  await d.tick();
  assert.equal(await alertText(d), '');
});

scenario('a failed read shows an alert, and the next good one removes it', async (w, d) => {
  goOffline(d);
  await d.tick();
  assert.match(await alertText(d), /No connection/);
  assert.equal(d.doc.getElementById('syncBanner'), null, 'no "Connected to" next to the alert');
  goOnline(d);
  await d.tick();
  assert.equal(await alertText(d), '');
  assert.ok(d.doc.getElementById('syncBanner'));
});

scenario('going offline shows the alert at once', async (w, d) => {
  goOffline(d);
  fire(d, 'offline');
  assert.match(await alertText(d), /No connection/);
});

scenario('an entry made offline is saved, once, when the connection returns', async (w, d) => {
  goOffline(d);
  d.addCash('Offline');
  assert.equal(await d.push(), 'retry');
  assert.match(await alertText(d), /kept on this device/);
  assert.equal(w.count('Cash Book', 'Offline'), 0);
  goOnline(d);
  fire(d, 'online');
  await sleep(AUTO_PUSH);
  assert.equal(w.count('Cash Book', 'Offline'), 1);
  assert.equal(await alertText(d), '');
});

scenario('a save whose answer was lost is not saved twice', async (w, d) => {
  let lost = 0;
  d.after = async kind => { if (kind === 'write' && !lost++) throw new TypeError('Load failed'); };
  d.addCash('Lost answer');
  assert.equal(await d.push(), 'retry');
  fire(d, 'online');
  await sleep(AUTO_PUSH);
  assert.equal(lost, 2);
  assert.equal(w.count('Cash Book', 'Lost answer'), 1);
  assert.equal(d.state.hasDirtyLocalChanges, false);
});

scenario('a save that fails after merging does not double another device\'s rows', async (w, d) => {
  const other = await w.device({ page: react });
  other.addCash('Theirs');
  await other.push();
  d.addCash('Mine');
  d.before = async kind => { if (kind === 'write') throw new TypeError('Load failed'); return 0; };
  assert.equal(await d.push(), 'retry');
  goOnline(d);
  assert.equal(await d.push(), 'ok');
  for (const x of ['Mine', 'Theirs', 'Tea', 'Courier']) assert.equal(w.count('Cash Book', x), 1, x);
});

test('closing the app before the answer to a save arrives does not save it twice', async () => {
  const w = createWorld();
  try {
    const d = await w.device({ page: react });
    d.addCash('Closed early'); d.deleteCash('Tea');
    d.after = async kind => { if (kind === 'write') await new Promise(() => {}); };
    void d.push();
    await sleep(100);
    const again = await w.device({ page: react, storage: Object.entries({ ...win(d).localStorage }) });
    await sleep(AUTO_PUSH);
    assert.equal(again.state.hasDirtyLocalChanges, false);
    for (const [x, n] of [['Closed early', 1], ['Tea', 0], ['Courier', 1]]) assert.equal(w.count('Cash Book', x), n, x);
  } finally { await sleep(50); w.close(); }
});

scenario('a reconnect keeps what another device saved meanwhile', async (w, d) => {
  const other = await w.device({ page: react });
  goOffline(d);
  d.addCash('Mine'); d.deleteCash('Tea');
  await d.push();
  other.addCash('Theirs');
  await other.push();
  goOnline(d);
  fire(d, 'online');
  await sleep(AUTO_PUSH);
  for (const [x, n] of [['Mine', 1], ['Theirs', 1], ['Courier', 1], ['Tea', 0]]) assert.equal(w.count('Cash Book', x), n, x);
});

scenario('a change that waits for Push Now is not pushed by a reconnect, and the alert still goes', async (w, d) => {
  d.addBook('Waiting');
  goOffline(d);
  fire(d, 'offline');
  assert.match(await alertText(d), /No connection/);
  goOnline(d);
  await d.tick();
  await sleep(AUTO_PUSH);
  assert.equal(await alertText(d), '');
  assert.equal(w.count('Street Collection', 'Waiting'), 0);
  assert.equal(d.state.hasDirtyBookCollections, true);
});

scenario('one busy answer from Google is not an alert, three in a row are', async (w, d) => {
  d.before = async () => 429;
  await d.tick(); await d.tick();
  assert.equal(await alertText(d), '');
  await d.tick();
  assert.match(await alertText(d), /not answering/);
});

scenario('losing access to the sheet says so', async (w, d) => {
  d.before = async () => 403;
  await d.tick();
  assert.match(await alertText(d), /can't open the sheet/);
});

scenario('an expired sign-in shows an alert without any request', async (w, d) => {
  passTime(d, 2 * HOUR);
  await d.tick();
  assert.match(await alertText(d), /sign-in has ended/);
  assert.ok(d.doc.getElementById('btnReconnect'));
});

scenario('a sign-in that Google rejects shows the alert, and Reconnect saves what was waiting', async (w, d) => {
  const google = fakeGoogle(d, 'ok');
  d.before = async () => 401;
  d.addCash('Waiting');
  assert.equal(await d.push(), 'error');
  assert.match(await alertText(d), /sign-in has ended/);
  goOnline(d);
  click(d, '#btnReconnect');
  await sleep(AUTO_PUSH);
  assert.equal(google.popups, 1);
  assert.equal(w.count('Cash Book', 'Waiting'), 1);
  assert.equal(await alertText(d), '');
});

scenario('a tap in the last minutes of the sign-in renews it', async (w, d) => {
  const google = fakeGoogle(d, 'ok');
  click(d, '[data-nav="cashbook"]');
  assert.equal(google.popups, 0, 'not while it has long to go');
  passTime(d, HOUR - 3 * 60e3);
  click(d, '[data-nav="bankbook"]');
  await sleep(20);
  click(d, '[data-nav="cashbook"]');
  assert.equal(google.popups, 1);
  passTime(d, 10 * 60e3);
  await d.tick();
  assert.equal(await alertText(d), '');
});

scenario('a blocked or closed popup is not opened again by itself', async (w, d) => {
  const google = fakeGoogle(d, 'popup_failed_to_open', 'ok');
  passTime(d, 2 * HOUR);
  await d.tick();
  click(d, '[data-nav="cashbook"]');
  await sleep(20);
  click(d, '[data-nav="bankbook"]');
  assert.equal(google.popups, 1);
  assert.match(await alertText(d), /sign-in has ended/);
  click(d, '#btnReconnect');
  await sleep(200);
  assert.equal(google.popups, 2);
  assert.equal(await alertText(d), '');
});

scenario('a late rejection of the old sign-in does not end the new one', async (w, d) => {
  fakeGoogle(d, 'ok');
  let release;
  const held = new Promise(r => { release = r; });
  d.before = async () => { await held; return 401; };
  const pull = d.sync(true);
  passTime(d, HOUR - 60e3);
  click(d, '[data-nav="cashbook"]');
  await sleep(20);
  goOnline(d);
  release();
  await pull;
  assert.equal(await alertText(d), '');
});

scenario('signing out on purpose is not an alert', async (w, d) => {
  const google = fakeGoogle(d, 'ok');
  click(d, '#btnGoogleSignOut');
  await d.tick();
  click(d, '[data-nav="cashbook"]');
  assert.equal(await alertText(d), '');
  assert.equal(google.popups, 0);
});

test('a device that was signed in asks to reconnect when the app is opened again', async () => {
  const w = createWorld();
  try {
    const first = await w.device({ page: react });
    await first.tick();
    const storage = Object.entries({ ...win(first).localStorage });
    const again = await w.device({ page: react, signedIn: false, storage });
    assert.match(await alertText(again), /sign-in has ended/);
    const fresh = await w.device({ page: react, signedIn: false });
    assert.equal(await alertText(fresh), '');
  } finally { await sleep(50); w.close(); }
});
