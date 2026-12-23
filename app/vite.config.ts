import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import autoprefixer from 'autoprefixer';
import tailwindcss from 'tailwindcss';
import { defineConfig, type Plugin } from 'vite';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

function readAppVersion(): string {
  const version = readFileSync(here('./index.html'), 'utf8').match(/const APP_VERSION = '([^']+)'/)?.[1];
  if (!version) throw new Error("app/index.html must contain const APP_VERSION = '...'");
  return version;
}

/** jsdom cannot run module scripts, so the test build is one page with one classic inline script. */
function inlineForJsdom(): Plugin {
  return {
    name: 'inline-for-jsdom',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const files = Object.values(bundle);
      const page = files.find(f => f.type === 'asset' && f.fileName === 'index.html');
      const scripts = files.filter(f => f.type === 'chunk');
      if (page?.type !== 'asset' || scripts.length !== 1) throw new Error('The test build needs exactly one page and one script.');
      const code = scripts[0].code.replaceAll('</script', '<\\/script');
      const html = String(page.source)
        .replace(/<script type="module"[^>]*><\/script>/, '')
        .replace(/<link rel="stylesheet"[^>]*href="[^"]*assets\/[^>]*>/, '');
      page.source = html.replace('</body>', () => `<script>${code}</script></body>`);
      for (const f of files) if (f !== page) delete bundle[f.fileName];
    }
  };
}

const BASES: Record<string, string> = { preview: '/sass-account/next/', live: '/sass-account/', test: '/sass-account/' };

export default defineConfig(({ mode, command }) => {
  const base = BASES[mode];
  if (!base) throw new Error(`Unknown mode "${mode}". Use --mode preview, live or test.`);
  const isTest = mode === 'test' && command === 'build';
  return {
    base,
    define: { __APP_VERSION__: JSON.stringify(readAppVersion()) },
    plugins: [react(), ...(isTest ? [inlineForJsdom()] : [])],
    css: { postcss: { plugins: [tailwindcss({ config: here('./tailwind.config.ts') }), autoprefixer()] } },
    build: {
      outDir: isTest ? 'dist-test' : `dist/${mode}`,
      emptyOutDir: true,
      ...(isTest ? { modulePreload: false, rolldownOptions: { output: { format: 'iife' as const, codeSplitting: false } } } : {})
    }
  };
});
