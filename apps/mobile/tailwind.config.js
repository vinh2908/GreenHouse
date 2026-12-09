/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{js,jsx,ts,tsx}', './components/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        primary: '#15803D',
        'primary-vivid': '#16A34A',
        'primary-dark': '#14532D',
        'primary-light': '#DCFCE7',
        secondary: '#0F766E',
        success: '#15803D',
        warning: '#D97706',
        error: '#DC2626',
        canvas: '#F7F7F4',
      },
    },
  },
  plugins: [],
};
