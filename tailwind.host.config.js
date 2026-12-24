// Tailwind do painel do organizador (index.html), incluindo as cartelas
// geradas para impressão. Antes vinha do CDN cdn.tailwindcss.com.
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './index.tsx', './audio.ts', './src/**/*.ts'],
  darkMode: 'class',
};
