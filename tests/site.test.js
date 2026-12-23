// The files that get published, as scripts/assemble-site.js leaves them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const site = path.join(__dirname, '..', '_site');
const read = file => fs.readFileSync(path.join(site, file), 'utf8');
const scripts = dir => fs.readdirSync(path.join(site, dir)).filter(f => f.endsWith('.js')).map(f => read(path.join(dir, f))).join('\n');
// The pattern that open tabs of every version look for.
const versionOf = html => html.match(/const APP_VERSION = '([^']+)'/)?.[1];

test('open tabs of the original app see a new version at the live address', () => {
  assert.ok(versionOf(read('index.html')));
  assert.notEqual(versionOf(read('index.html')), versionOf(read('classic/index.html')));
});

test('the live app uses the browser data of the original app, and the preview does not', () => {
  const isPreview = code => code.includes('Practice version.');
  assert.ok(!isPreview(scripts('assets')), 'the live address must not serve the preview, which cannot save');
  assert.ok(isPreview(scripts('next/assets')));
});

test('every file that a page asks for is published', () => {
  for (const page of ['index.html', 'next/index.html']) {
    const files = [...read(page).matchAll(/(?:src|href)="\/sass-account\/([^"]+)"/g)].map(m => m[1]);
    assert.ok(files.length >= 2, page);
    for (const f of files) assert.ok(fs.existsSync(path.join(site, f)), `${page} asks for ${f}`);
  }
});

test('the original app is kept unchanged at /classic/', () => {
  assert.equal(read('classic/index.html'), fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'));
});
