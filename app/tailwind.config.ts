import { fileURLToPath } from 'node:url';
import type { Config } from 'tailwindcss';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default {
  content: [here('./index.html'), here('./src/**/*.{ts,tsx}')],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['Plus Jakarta Sans', 'Inter', 'system-ui', 'sans-serif']
      },
      boxShadow: {
        soft: '0 1px 2px rgba(15, 23, 42, 0.04), 0 8px 24px -12px rgba(15, 46, 46, 0.08)',
        card: '0 1px 3px rgba(15, 23, 42, 0.05), 0 12px 32px -16px rgba(15, 61, 58, 0.14)'
      }
    }
  }
} satisfies Config;
