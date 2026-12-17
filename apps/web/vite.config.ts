import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The repo-root .env holds the shared Supabase credentials.
  envDir: '../..',
  server: { port: 5174 },
});
