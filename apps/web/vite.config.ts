import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const api = process.env.API_URL ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  server: { port: 5173, strictPort: true, proxy: { '/api': api } },
  preview: { port: 4173, proxy: { '/api': api } },
  // Tells what the browser has kept from an older version apart from what this one understands.
  define: { __BUILD__: JSON.stringify(process.env.RENDER_GIT_COMMIT ?? new Date().toISOString()) },
  build: { target: 'es2022', chunkSizeWarningLimit: 700,
    // Libraries change rarely. In a file of their own they stay in the browser's cache when the app is updated.
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'vendor', test: /node_modules[\\/](react|react-dom|react-router|scheduler|@tanstack|sonner|tailwind-merge|luxon)[\\/]/ }] } } },
  },
});
