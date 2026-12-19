import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--color-canvas)',
        surface: 'var(--color-surface)',
        raised: 'var(--color-raised)',
        hairline: 'var(--color-hairline)',
        strong: 'var(--color-strong)',
        foreground: 'var(--color-text)',
        muted: 'var(--color-muted)',
        faint: 'var(--color-faint)',
        accent: 'var(--color-accent)',
        ok: 'var(--color-ok)',
        warn: 'var(--color-warn)',
        info: 'var(--color-info)',
      },
      borderRadius: {
        control: '6px',
        card: '8px',
        panel: '14px',
        modal: '20px',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
      },
    },
  },
} satisfies Config
