/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        atelier: {
          bg: 'rgb(var(--bg-main) / <alpha-value>)',
          surface: 'rgb(var(--bg-surface) / <alpha-value>)',
          subtle: 'rgb(var(--bg-subtle) / <alpha-value>)',
          text: 'rgb(var(--text-main) / <alpha-value>)',
          muted: 'rgb(var(--text-muted) / <alpha-value>)',
          primary: 'rgb(var(--primary) / <alpha-value>)',
          primaryHover: 'rgb(var(--primary-hover) / <alpha-value>)',
          primaryLight: 'rgb(var(--primary-light) / <alpha-value>)',
          sauge: 'rgb(var(--accent-green) / <alpha-value>)',
          saugeLight: 'rgb(var(--accent-green-light) / <alpha-value>)',
          amber: 'rgb(var(--accent-amber) / <alpha-value>)',
          amberLight: 'rgb(var(--accent-amber-light) / <alpha-value>)',
          border: 'rgb(var(--border) / <alpha-value>)',
          borderDark: 'rgb(var(--border-dark) / <alpha-value>)',
        }
      },
      fontFamily: {
        serif: ['Georgia', 'serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      }
    },
  },
  plugins: [],
}
