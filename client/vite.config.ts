import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Private, transactional and token-bearing areas: never crawled. */
const DISALLOWED = [
  '/account',
  // Not a bare '/organizer' prefix: that would also block public /organizers/<slug> pages.
  '/organizer$',
  '/organizer/',
  '/admin',
  '/checkout',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/check-email',
  '/verify-email',
  '/confirm-email',
  '/invitations',
  '/unsubscribe',
];

/**
 * robots.txt generated per build so the Sitemap line points at this
 * environment's API (the sitemap is served by `GET /api/v1/seo/sitemap.xml`).
 * The line is omitted when the API URL is not an absolute https URL.
 */
function robotsTxt(): Plugin {
  let body = '';
  const build = (api: string) => {
    const lines = ['User-agent: *', 'Allow: /', ...DISALLOWED.map((p) => `Disallow: ${p}`)];
    if (/^https:\/\//.test(api))
      lines.push('', `Sitemap: ${api.replace(/\/+$/, '')}/seo/sitemap.xml`);
    return `${lines.join(String.fromCharCode(10))}${String.fromCharCode(10)}`;
  };
  return {
    name: 'eventra-robots-txt',
    configResolved(config) {
      body = build(String(config.env.VITE_API_BASE_URL ?? ''));
    },
    configureServer(server) {
      server.middlewares.use('/robots.txt', (_req, res) => {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(body);
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: body });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), robotsTxt()],
  resolve: {
    // Mirrors the "@/*" path in tsconfig.json. Vite resolves "/src" from the project root.
    alias: { '@': '/src' },
  },
  optimizeDeps: {
    // Dependencies first imported by lazy routes. Pre-bundling them up front
    // avoids Vite re-optimizing mid-session (which can load a second copy of React).
    include: [
      'react-hook-form',
      '@hookform/resolvers/zod',
      'zod',
      'motion/react',
      'radix-ui',
      'lucide-react',
      'sonner',
    ],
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
