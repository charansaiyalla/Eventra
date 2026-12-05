import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // Mirrors the "@/*" path in tsconfig.json. Vite resolves "/src" from the project root.
    alias: { '@': '/src' },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  preview: {
    port: 4173,
  },
  build: {
    rolldownOptions: {
      output: {
        // Long-lived vendor chunks: they change far less often than app code,
        // so browsers keep them cached across deployments.
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/].*(react-dom|scheduler)[\\/]/ },
            { name: 'router', test: /node_modules[\\/].*react-router[\\/]/ },
            { name: 'data', test: /node_modules[\\/].*(@tanstack|axios)[\\/]/ },
          ],
        },
      },
    },
  },
});
