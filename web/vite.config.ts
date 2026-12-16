import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

const buildVersion = Date.now().toString(36);

function emitVersionJsonPlugin(version: string): Plugin {
  return {
    name: 'edg-emit-version-json',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({
          version,
          builtAt: new Date().toISOString(),
          mandatory: process.env.VITE_MANDATORY_UPDATE === 'true',
        }),
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), emitVersionJsonPlugin(buildVersion)],
  define: {
    __APP_BUILD_VERSION__: JSON.stringify(buildVersion),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
  },
});
