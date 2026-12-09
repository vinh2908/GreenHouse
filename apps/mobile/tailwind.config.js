/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{js,jsx,ts,tsx}', './components/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        primary: '#4ADE80',
        'primary-vivid': '#22C55E',
        'primary-dark': '#22C55E',
        'primary-light': '#86EFAC',
        'primary-deep': '#15803D',
        secondary: '#0F766E',
        success: '#22C55E',
        warning: '#D97706',
        error: '#DC2626',
        canvas: '#F8FCF9',
      },
    },
  },
  plugins: [],
};
