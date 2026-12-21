module.exports = {
  content: ['./app/**/*.{ts,tsx}', './ui/**/*.{ts,tsx}', './*.tsx'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {surface: '#FFFFFF', ink: '#172337', accent: '#315EED'},
    },
  },
};
