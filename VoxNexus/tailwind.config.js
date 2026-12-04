/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', '"Noto Sans Devanagari"', '"Noto Sans Tamil"', 'system-ui', 'sans-serif'],
        display: ['"Space Grotesk"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        ink: { 950: '#05070D', 900: '#0A0E18', 850: '#0E1320', 800: '#121828', 700: '#1A2236', 600: '#26304A' },
        brand: { teal: '#0D9488', cyan: '#0891B2', indigo: '#4F46E5', coral: '#F97360', mint: '#D1FAE5', cream: '#FFF7ED' },
      },
      boxShadow: {
        glow: '0 0 0 1px rgba(13,148,136,.25), 0 10px 30px -12px rgba(13,148,136,.35)',
        card: '0 1px 2px rgba(15,23,42,.04), 0 8px 24px -12px rgba(15,23,42,.12)',
      },
      keyframes: {
        'pulse-ring': { '0%': { transform: 'scale(.9)', opacity: '.7' }, '100%': { transform: 'scale(1.6)', opacity: '0' } },
        shimmer: { '0%': { backgroundPosition: '-400px 0' }, '100%': { backgroundPosition: '400px 0' } },
        float: { '0%,100%': { transform: 'translateY(0)' }, '50%': { transform: 'translateY(-6px)' } },
      },
      animation: {
        'pulse-ring': 'pulse-ring 1.6s cubic-bezier(.2,.6,.3,1) infinite',
        shimmer: 'shimmer 1.4s linear infinite',
        float: 'float 4s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
