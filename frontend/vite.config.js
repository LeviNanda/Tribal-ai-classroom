import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The React dev server talks to the Express/Mongoose backend on :3000.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/covers': 'http://localhost:3000'
    }
  }
});
