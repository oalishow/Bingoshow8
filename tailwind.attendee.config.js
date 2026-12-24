// Tailwind do Painel do Público (attendee.html).
// Antes vinha do CDN cdn.tailwindcss.com com esta mesma configuração.
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./attendee.html', './attendee.tsx', './src/**/*.ts'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        brand: {
          bg: 'var(--color-bg)',
          card: 'var(--color-card)',
          border: 'var(--color-border)',
          text: 'var(--color-text)'
        }
      },
      animation: {
        'bounce-in': 'bounceIn 0.6s cubic-bezier(0.175, 0.885, 0.32, 1.275) both',
        'fade-in': 'fadeIn 0.5s ease-out both',
      },
      keyframes: {
        bounceIn: {
          '0%': { transform: 'scale(0)', opacity: '0' },
          '50%': { transform: 'scale(1.1)' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
        fadeIn: {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        }
      }
    }
  }
};
