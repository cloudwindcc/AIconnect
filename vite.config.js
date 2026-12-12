import { defineConfig } from 'vite';
import { copyFileSync } from 'node:fs';
export default defineConfig({
  server: {
    fs: {
      deny: ['.env', '.env.*', '**/*.{crt,pem,sqlite,db}', '**/.git/**', '**/.private/**', '**/.local/**'],
    },
  },
  plugins: [
    {
      name: 'include-headers',
      apply: 'build',
      closeBundle() {
        copyFileSync('_headers', 'dist/_headers');
      },
    },
  ],
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1100 },
  test: { environment: 'node', include: ['tests/**/*.test.js'] },
});
