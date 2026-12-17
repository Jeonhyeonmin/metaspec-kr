import typography from '@tailwindcss/typography';

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{astro,html,js,jsx,md,mdx,svelte,ts,tsx,vue}'],
  darkMode: 'class', // 라이트 페이퍼 단일 모드: .dark 클래스를 붙이지 않는다
  theme: {
    extend: {
      colors: {
        ink: '#111111',
        body: '#555555',
        cobalt: '#C2410C',
        night: '#111111',
        surface: '#FFFFFF',
        skyaccent: '#FF5500',
      },
      fontFamily: {
        sans: [
          'Pretendard Variable',
          'Pretendard',
          'Pretendard Fallback',
          '-apple-system',
          'BlinkMacSystemFont',
          'system-ui',
          'sans-serif',
        ],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      typography: {
        DEFAULT: {
          css: {
            '--tw-prose-body': '#222222',
            '--tw-prose-headings': '#111111',
            '--tw-prose-links': '#C2410C',
            '--tw-prose-bold': '#111111',
            '--tw-prose-counters': '#525252',
            '--tw-prose-bullets': '#737373',
            '--tw-prose-hr': '#DCDCD8',
            '--tw-prose-quotes': '#18181B',
            '--tw-prose-quote-borders': '#FF5500',
            '--tw-prose-captions': '#525252',
            '--tw-prose-code': '#18181B',
            '--tw-prose-pre-code': '#E2E8F0',
            '--tw-prose-pre-bg': '#0F172A',
            '--tw-prose-th-borders': '#DCDCD8',
            '--tw-prose-td-borders': '#D4D4D4',
            '--tw-prose-invert-body': '#E5E5E5',
            '--tw-prose-invert-headings': '#FFFFFF',
            '--tw-prose-invert-links': '#FB923C',
            '--tw-prose-invert-bold': '#FFFFFF',
            '--tw-prose-invert-counters': '#949494',
            '--tw-prose-invert-bullets': '#737373',
            '--tw-prose-invert-hr': '#404040',
            '--tw-prose-invert-quotes': '#FFFFFF',
            '--tw-prose-invert-quote-borders': '#FB923C',
            '--tw-prose-invert-captions': '#949494',
            '--tw-prose-invert-code': '#FFFFFF',
            '--tw-prose-invert-pre-code': '#E2E8F0',
            '--tw-prose-invert-pre-bg': '#1C1C1C',
            '--tw-prose-invert-th-borders': '#525252',
            '--tw-prose-invert-td-borders': '#404040',
            h2: { fontWeight: '800', letterSpacing: '-0.02em', lineHeight: '1.15' },
            h3: { fontWeight: '800', letterSpacing: '-0.02em', lineHeight: '1.15' },
            a: { textUnderlineOffset: '3px' },
            table: { fontSize: '0.92em' },
          },
        },
      },
    },
  },
  plugins: [typography],
};
