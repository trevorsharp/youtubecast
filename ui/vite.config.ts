import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '^/(api|videos)/|^/[^/]+/feed': { target: 'http://localhost:3001' },
    },
  },
});
