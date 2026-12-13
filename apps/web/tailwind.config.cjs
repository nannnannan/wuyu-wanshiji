/** @type {import('tailwindcss').Config} */
module.exports = {
  content: { relative: true, files: ['./index.html', './src/**/*.{ts,tsx}'] },
  theme: { extend: { colors: { ink: 'var(--ink)', jade: 'var(--jade)', cinnabar: 'var(--cinnabar)', paper: 'var(--paper)' } } },
};
