/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace']
      },
      colors: {
        surface: {
          0: '#070B11',
          1: '#0D131D',
          2: '#131C2A',
          3: '#1B2738'
        },
        pitch: {
          400: '#34D399',
          500: '#10B981',
          600: '#059669'
        },
        gold: {
          400: '#FBBF24',
          500: '#F59E0B'
        }
      },
      animation: {
        'pulse-live': 'pulseLive 1.8s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'ball-pop': 'ballPop 0.35s cubic-bezier(0.16, 1, 0.3, 1)'
      },
      keyframes: {
        pulseLive: {
          '0%, 100%': { opacity: '1', transform: 'scale(1)' },
          '50%': { opacity: '0.45', transform: 'scale(0.85)' }
        },
        ballPop: {
          '0%': { opacity: '0', transform: 'translateY(-8px) scale(0.96)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)' }
        }
      }
    }
  },
  plugins: []
};
