// Runs the app in jsdom as one or more devices sharing an in-memory Google Sheet.
// APP_HTML picks the page: the original index.html (default) or the React test build.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const HOOK = 'function bootstrapApp() {';

/** Reads a built page and prepares it for jsdom: no external scripts, and window.__t exposed. */
function loadPage(file) {
  const source = fs.readFileSync(file, 'utf8');
  // The React test build sets window.__t itself (app/src/main.tsx).
  if (!source.includes(HOOK) && !source.includes('__t:')) throw new Error(`No test hook in ${file}: update the harness`);
  return source
    .replace(/<script src="[^"]+"[^>]*><\/script>/g, '')
    .replace('tailwind.config =', 'window.tailwindConfig =')
    .replace(HOOK, `window.__t = { get state() { return state; }, sync: syncAllFromGoogleSheet, push: pushToGoogleSheet, deleted: userDeletedFrom }; ${HOOK}`);
}
const defaultPage = loadPage(process.env.APP_HTML || path.join(__dirname, '..', 'index.html'));

const sleep = ms => new Promise(r => setTimeout(r, ms));
const clone = v => JSON.parse(JSON.stringify(v));

/** `today` (such as '2027-04-02') sets the devices' clock. Every sheet id shows `sheet`, except those added to `others`. */
function createWorld({ activityTab = true, tabs = {}, today } = {}) {
  const sheet = {
    'Bank Book': [['S No', 'Date', 'Particular', 'Purpose', 'Reference', 'Inward', 'Outward', 'Bank Balance'],
      ['1', '09/04/2026', 'Donor A', 'Seva & Offerings', '451', '5000.00', '', '5000'],
      ['2', '10/04/2026', 'Donor B', 'Seva & Offerings', '452', '200.00', '', '5200']],
    'Cash Book': [['S No', 'Date', 'Particular', 'Inward', 'Outward', 'Current Balance', 'Category'],
      ['', '01/04/2026', 'Opening Balance', '1,000.00'],
      ['1', '26/05/2026', 'Tea', '', '100.00', '900.00', 'Cash Expense'],
      ['2', '27/05/2026', 'Courier', '', '225.00', '675.00', 'Cash Expense']],
    'Cheques Issued': [['S No', 'Issued Date', 'Cheque Number', 'Cheque Name', 'Purpose', 'Amount', 'Cleared Date', 'Status'],
      ['1', '21/10/2026', '649581', 'Self', 'Recurring', '12135', '2026-12-02', 'Cleared', 'Cheque'],
      ['2', '22/10/2026', '649582', 'Printer', 'Books', '900', '', 'Pending', 'Cheque']],
    'Street Collection': [['Book Number', 'Date', 'Responsible', 'Total Amount', 'Remarks', 'Street Names'],
      ['1', '2026-12-01', 'Ravi', '500', '', 'North St'], ['2', '2026-12-02', 'Mani', '700', '', 'South St']],
    'Special Book Collection': [['Book Number', 'Date', 'Responsible', 'Total Amount'], ['1', '2026-12-01', 'Guru', '1000']],
    ...clone(tabs)
  };
  if (activityTab) sheet['Activity Log'] = [['Time', 'Device', 'Action', 'Book', 'Date', 'Details', 'Amount', 'Rows in book after save']];

  const colN = c => c.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  /** Other spreadsheets, by id. */
  const others = {};

  const parseRange = r => {
    const m = r.match(/^'(.+?)'(?:!([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?)?$/);
    if (!m) throw new Error(`bad range ${r}`);
    return { tab: m[1], col: m[2] ? colN(m[2]) : 0, row: m[3] ? Number(m[3]) - 1 : 0, cell: Boolean(m[2]), width: m[4] ? colN(m[4]) - colN(m[2]) + 1 : 1 };
  };
  const write = (sheet, { range, values }) => {
    const { tab, col, row } = parseRange(range);
    const t = sheet[tab];
    values.forEach((vals, i) => {
      while (t.length <= row + i) t.push([]);
      vals.forEach((v, j) => { t[row + i][col + j] = v === '' ? '' : String(v); });
    });
    for (const r of t) {
      for (let i = 0; i < r.length; i++) if (r[i] == null) r[i] = '';
      while (r.length && r[r.length - 1] === '') r.pop();
    }
    while (t.length && t[t.length - 1].length === 0) t.pop();
  };
  const reply = (status, body = {}) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });

  const main = sheet;
  // `device.before(kind)` and `device.after(kind)` let a test pause or fail one
  // request: kind is 'read' or 'write'.
  const serve = async (device, rawUrl, opts = {}) => {
    const url = decodeURIComponent(String(rawUrl));
    if (url.includes('?v=')) return reply(200);
    if (url.includes('/gviz/')) return reply(403); // signed out: the sheet is private
    const sheet = others[url.match(/spreadsheets\/([^/:?]+)/)?.[1]] ?? main;
    if (url.includes('values:batchGet')) {
      const forced = await device.before('read');
      if (forced) return reply(forced);
      const ranges = [...url.matchAll(/ranges=([^&]+)/g)].map(m => parseRange(m[1]));
      if (ranges.some(r => !sheet[r.tab])) return reply(400);
      const body = { valueRanges: ranges.map(r => {
        if (!r.cell) return { values: clone(sheet[r.tab]) };
        const row = (sheet[r.tab][r.row] || []).slice(r.col, r.col + r.width).map(v => v ?? '');
        while (row.at(-1) === '') row.pop();
        return row.length ? { values: [row] } : {};
      }) };
      await device.after('read');
      return reply(200, body);
    }
    if (url.includes('values:batchUpdate')) {
      const forced = await device.before('write');
      if (forced) return reply(forced);
      const { data } = JSON.parse(opts.body);
      if (data.some(d => !sheet[parseRange(d.range).tab])) return reply(400);
      data.forEach(d => write(sheet, d));
      await device.after('write');
      return reply(200);
    }
    if (url.includes(':append')) {
      if (!sheet['Activity Log']) return reply(400);
      sheet['Activity Log'].push(...JSON.parse(opts.body).values.map(r => r.map(String)));
      return reply(200);
    }
    if (url.endsWith(':batchUpdate')) {
      const { title } = JSON.parse(opts.body).requests[0].addSheet.properties;
      if (sheet[title]) return { ...reply(400), text: async () => 'already exists' };
      sheet[title] = [];
      return reply(200);
    }
    throw new Error(`unexpected fetch ${url}`);
  };

  const windows = [];
  async function device({ page = defaultPage, tokenKey = 'sass_oauth_token_2026_v1', saved, signedIn = true, storage = [] } = {}) {
    const d = { before: async () => 0, after: async () => {} };
    const dom = new JSDOM(page, {
      runScripts: 'dangerously', url: 'https://example.test/sass-account/', pretendToBeVisual: true,
      beforeParse(w) {
        w.fetch = (u, o) => serve(d, u, o);
        if (today) {
          const RealDate = w.Date, shift = Date.parse(`${today}T06:00:00`) - Date.now();
          w.Date = class extends RealDate {
            constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + shift); }
            static now() { return RealDate.now() + shift; }
          };
        }
        w.setInterval = () => 0; // tests trigger background pulls themselves
        w.console.warn = () => {};
        if (signedIn) w.sessionStorage.setItem(tokenKey, JSON.stringify({ token: 'tok', expiry: (today ? Date.parse(`${today}T06:00:00`) : Date.now()) + 3600e3 }));
        storage.forEach(([k, v]) => w.localStorage.setItem(k, v));
        if (saved) w.localStorage.setItem('sass_bankbook_cashbook_2026_v7', saved);
        w.Chart = function () { return { destroy() {}, update() {} }; };
        w.HTMLCanvasElement.prototype.getContext = () => null;
        w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {} });
      }
    });
    windows.push(dom.window);
    await sleep(150);
    const t = dom.window.__t;
    // Not Object.assign: it would read `state` once, and React replaces the state object.
    return Object.defineProperties(d, Object.getOwnPropertyDescriptors({
      doc: dom.window.document,
      get state() { return t.state; },
      deleted: t.deleted,
      push: () => t.push(),
      sync: silent => t.sync(silent),
      openNewYear: address => t.openNewYear(address), // React only
      tick: () => t.tick(), // React only: what the 5-second timer does
      cash: () => t.state.entries.filter(e => e.book === 'Cash'),
      addCash(particular, amount = 50) {
        t.state.entries.push({ id: `t_${particular}`, date: '2026-12-20', book: 'Cash', type: 'OUTWARD', particular, category: 'Misc', reference: '', amount });
        t.state.hasDirtyLocalChanges = true;
      },
      addBook(responsible, stream = 'Street Collection', amount = 400) {
        t.state.bookCollections.push({ id: `t_${responsible}`, stream, bookLabel: `Book ${responsible}`, date: '2026-12-21', responsible, amount, remarks: '', streetNames: '' });
        t.state.hasDirtyBookCollections = true;
      },
      deleteCash(particular) {
        t.state.entries = t.state.entries.filter(e => !(e.book === 'Cash' && e.particular === particular));
        t.deleted.cash = true;
        t.state.hasDirtyLocalChanges = true;
      }
    }));
  }

  return {
    sheet, others, device,
    count: (tab, text) => sheet[tab].filter(r => r.join('|').includes(text)).length,
    close: () => windows.forEach(w => w.close())
  };
}

/** A promise that a test resolves by hand. */
function gate() {
  let open;
  const wait = new Promise(r => { open = r; });
  return { wait, open };
}

module.exports = { createWorld, loadPage, gate, sleep };
