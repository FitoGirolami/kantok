import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Middleware exclusivo de servidor local de desarrollo (NUNCA se incluye en dist/ ni GitHub Pages).
 * Permite leer paquetes ROCKVOX procesados desde corpus/procesados/ para sesiones locales de validación humana.
 */
function localCorpusDevPlugin(): Plugin {
  return {
    name: 'rock-y-voz-local-corpus-dev',
    apply: 'serve',
    configureServer(server) {
      const processedRoot = path.resolve(__dirname, 'corpus', 'procesados');

      server.middlewares.use('/__local_pilot__', (req, res, next) => {
        const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);

        if (reqPath === '/list' || reqPath === '/list/') {
          if (!fs.existsSync(processedRoot)) {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ packages: [] }));
            return;
          }
          const dirs = fs
            .readdirSync(processedRoot, { withFileTypes: true })
            .filter((d) => d.isDirectory() && d.name.endsWith('.rockvox'))
            .map((d) => d.name)
            .sort();
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ packages: dirs }));
          return;
        }

        const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
        const fullPath = path.resolve(processedRoot, safeRel);
        if (!fullPath.startsWith(processedRoot) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
          next();
          return;
        }

        const ext = path.extname(fullPath).toLowerCase();
        const mimeMap: Record<string, string> = {
          '.json': 'application/json; charset=utf-8',
          '.lrc': 'text/plain; charset=utf-8',
          '.txt': 'text/plain; charset=utf-8',
          '.sha256': 'text/plain; charset=utf-8',
          '.wav': 'audio/wav',
          '.mp3': 'audio/mpeg',
          '.ogg': 'audio/ogg',
        };
        res.setHeader('Content-Type', mimeMap[ext] || 'application/octet-stream');
        fs.createReadStream(fullPath).pipe(res);
      });
    },
  };
}

// Configurado para el dominio raíz oficial https://kantok.app/
export default defineConfig({
  base: '/',
  plugins: [react(), localCorpusDevPlugin()],
  server: {
    port: 5173,
    strictPort: false,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
