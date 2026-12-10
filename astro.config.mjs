import { defineConfig } from 'astro/config';

// Runs at http://localhost:4322/
// To serve the build through Apache instead: BASE=/static/naomi-books/dist npm run build
export default defineConfig({
  base: process.env.BASE ?? '/',
  server: { port: 4322 },
  devToolbar: { enabled: false },
  // bundle three.js when the dev server starts, so it is never found late and served stale
  vite: { optimizeDeps: { include: ['three'] } },
});
