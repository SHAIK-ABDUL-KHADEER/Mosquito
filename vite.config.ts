import { defineConfig } from 'vite';
import { colyseus } from 'colyseus/vite';

export default defineConfig({
  // the game server (server/index.ts) runs inside the Vite dev server: one `npm run dev` starts both
  plugins: [colyseus({ serverEntry: './server/index.ts' })],
  server: { port: 5173, open: false },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
