// Puts the published site together in _site/ from the two React builds and the
// original app:
//   /          the app (app/dist/live)
//   /classic/  the original app (index.html). It uses the same sheet, sign-in and
//              browser data as the app, so moving back to it loses nothing.
//   /next/     the preview (app/dist/preview), which never writes to the live sheet
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const site = path.join(root, '_site');

fs.rmSync(site, { recursive: true, force: true });
fs.cpSync(path.join(root, 'app/dist/live'), site, { recursive: true });
fs.cpSync(path.join(root, 'app/dist/preview'), path.join(site, 'next'), { recursive: true });
fs.mkdirSync(path.join(site, 'classic'));
fs.copyFileSync(path.join(root, 'index.html'), path.join(site, 'classic/index.html'));
