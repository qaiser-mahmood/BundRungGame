import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) return id.includes('canvas-confetti') ? 'confetti' : 'vendor';
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
  },
});
