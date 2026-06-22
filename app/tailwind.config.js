/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './pages/**/*.{js,jsx}',
    './components/**/*.{js,jsx}',
  ],
  theme: {
    extend: {
      colors: {
        cream: '#F5F3EF',
        ink: '#1A1A1A',
        teal: '#00C9A7',
        orange: '#E8622A',
      },
    },
  },
  plugins: [],
};
