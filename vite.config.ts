import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const ALLOWED_AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.ogg', '.m4a']);

function stripExtAndCleanTitle(filename: string): string {
  return path.basename(filename, path.extname(filename)).replace(/^\d+[\s._-]+/, '').trim() || filename;
}

/**
 * Middleware exclusivo de servidor local de desarrollo (NUNCA se incluye en dist/ ni GitHub Pages).
 * Expone la biblioteca completa local (canciones listas + en preparación + pendientes)
 * y permite agregar nuevas canciones a corpus/originales/ de forma segura.
 */
function localCorpusDevPlugin(): Plugin {
  return {
    name: 'rock-y-voz-local-corpus-dev',
    apply: 'serve',
    configureServer(server) {
      const originalsRoot = path.resolve(__dirname, 'corpus', 'originales');
      const processedRoot = path.resolve(__dirname, 'corpus', 'procesados');

      server.middlewares.use('/__local_pilot__', (req, res, next) => {
        const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);

        // 1. Subida local segura de canciones (MP3 / WAV / FLAC / OGG / M4A) hacia corpus/originales/
        if (req.method === 'POST' && (reqPath === '/upload' || reqPath === '/upload/')) {
          const rawHeaderName = String(req.headers['x-filename'] || '');
          const decodedName = decodeURIComponent(rawHeaderName);
          const safeName = path.basename(decodedName).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
          const ext = path.extname(safeName).toLowerCase();

          if (!safeName || !ALLOWED_AUDIO_EXTS.has(ext)) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: 'Formato no compatible. Usa MP3, WAV, FLAC, OGG o M4A.' }));
            return;
          }

          fs.mkdirSync(originalsRoot, { recursive: true });
          const destPath = path.resolve(originalsRoot, safeName);
          if (!destPath.startsWith(originalsRoot)) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: 'Nombre de archivo inválido.' }));
            return;
          }

          if (fs.existsSync(destPath)) {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: true, filename: safeName, alreadyExists: true }));
            return;
          }

          const tmpPath = `${destPath}.uploading`;
          const writeStream = fs.createWriteStream(tmpPath);
          req.pipe(writeStream);
          writeStream.on('finish', () => {
            try {
              fs.renameSync(tmpPath, destPath);
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ ok: true, filename: safeName, alreadyExists: false }));
            } catch (err) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ ok: false, error: String(err) }));
            }
          });
          writeStream.on('error', (err) => {
            try {
              fs.unlinkSync(tmpPath);
            } catch {
              // ignorar
            }
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: String(err) }));
          });
          return;
        }

        // 2. Listado simple de carpetas *.rockvox
        if (reqPath === '/list' || reqPath === '/list/') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          if (!fs.existsSync(processedRoot)) {
            res.end(JSON.stringify({ packages: [] }));
            return;
          }
          const dirs = fs
            .readdirSync(processedRoot, { withFileTypes: true })
            .filter((d) => d.isDirectory() && d.name.endsWith('.rockvox'))
            .map((d) => d.name)
            .sort();
          res.end(JSON.stringify({ packages: dirs }));
          return;
        }

        // 3. Biblioteca completa unificada: fusiona library_index.json + queue_state.json + corpus/originales/
        if (reqPath === '/library' || reqPath === '/library/') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');

          type SongEntry = {
            songId: string;
            packageFolder: string | null;
            filename: string | null;
            title: string;
            artist: string;
            album?: string | null;
            durationSec: number;
            key: string;
            scale: string;
            bpm: number | null;
            language: string;
            status: 'ready' | 'preparing' | 'pending' | 'error';
            vocalMatchReady: boolean;
            integrityVerified: boolean;
            packageSizeMb: number;
            completedAt: string | null;
          };

          const byKey = new Map<string, SongEntry>();
          const seenFilenames = new Set<string>();
          let queueStatus = 'idle';
          let activeSongTitle: string | null = null;
          let duplicatesSkipped = 0;

          // Leer queue_state.json (fuente autoritativa de TODAS las canciones inventariadas)
          const queuePath = path.join(processedRoot, 'queue_state.json');
          if (fs.existsSync(queuePath)) {
            try {
              const qData = JSON.parse(fs.readFileSync(queuePath, 'utf-8')) as {
                status?: string;
                items?: Array<Record<string, unknown>>;
              };
              queueStatus = qData.status || 'idle';
              for (const item of qData.items || []) {
                const rawStatus = String(item.status || 'pending');
                if (rawStatus === 'duplicate_skipped') {
                  duplicatesSkipped++;
                  continue;
                }
                const filename = typeof item.filename === 'string' ? item.filename : null;
                if (filename) seenFilenames.add(filename.toLowerCase());

                const folder = typeof item.packageFolder === 'string' ? item.packageFolder : null;
                const folderExists =
                  Boolean(folder) && fs.existsSync(path.join(processedRoot, folder!, 'manifest.json'));

                let status: SongEntry['status'] = 'pending';
                if (rawStatus === 'completed' && folderExists) status = 'ready';
                else if (rawStatus === 'in_progress') {
                  status = 'preparing';
                  activeSongTitle = String(item.title || filename || '');
                } else if (rawStatus === 'failed') status = 'error';

                const verif = (item.verification as Record<string, unknown> | undefined) || {};
                const quality = (verif.quality as Record<string, unknown> | undefined) || {};
                const songId = String(item.songId || filename || 'song');

                byKey.set(songId, {
                  songId,
                  packageFolder: status === 'ready' ? folder : null,
                  filename,
                  title: String(item.title || (filename ? stripExtAndCleanTitle(filename) : songId)),
                  artist: String(item.artist || 'Artista local'),
                  album: typeof item.album === 'string' ? item.album : null,
                  durationSec: Number(item.durationSec || 0),
                  key: String(quality.key || 'E'),
                  scale: String(quality.scale || 'minor'),
                  bpm: typeof quality.bpm === 'number' ? quality.bpm : null,
                  language: String(quality.language || 'es'),
                  status,
                  vocalMatchReady: Boolean(verif.vocalMatchPresent),
                  integrityVerified: Boolean(verif.valid),
                  packageSizeMb: Number(verif.packageSizeMb || 0),
                  completedAt: typeof item.completedAt === 'string' ? item.completedAt : null,
                });
              }
            } catch {
              // Si queue_state está en medio de un reemplazo momentáneo, respaldar con escaneo directo
            }
          }

          // Incorporar cualquier paquete *.rockvox en corpus/procesados/ que aún no esté en byKey
          if (fs.existsSync(processedRoot)) {
            for (const d of fs.readdirSync(processedRoot, { withFileTypes: true })) {
              if (!d.isDirectory() || !d.name.endsWith('.rockvox')) continue;
              const mPath = path.join(processedRoot, d.name, 'manifest.json');
              if (!fs.existsSync(mPath)) continue;
              try {
                const m = JSON.parse(fs.readFileSync(mPath, 'utf-8'));
                const songId = String(m.songId || d.name.replace(/\.rockvox$/, ''));
                const existing = byKey.get(songId);
                if (existing && existing.status === 'ready') continue;
                const origFile = typeof m.source?.originalFilename === 'string' ? m.source.originalFilename : null;
                if (origFile) seenFilenames.add(origFile.toLowerCase());
                byKey.set(songId, {
                  songId,
                  packageFolder: d.name,
                  filename: origFile,
                  title: String(m.metadata?.title || d.name),
                  artist: String(m.metadata?.artist || 'Artista local'),
                  album: m.metadata?.album ?? null,
                  durationSec: Number(m.source?.durationSec ?? 0),
                  key: String(m.metadata?.key ?? 'E'),
                  scale: String(m.metadata?.scale ?? 'minor'),
                  bpm: typeof m.metadata?.bpm === 'number' ? m.metadata.bpm : null,
                  language: String(m.metadata?.language ?? 'es'),
                  status: 'ready',
                  vocalMatchReady: fs.existsSync(path.join(processedRoot, d.name, 'vocal_match.json')),
                  integrityVerified: true,
                  packageSizeMb: existing?.packageSizeMb ?? 0,
                  completedAt: m.createdAt ?? null,
                });
              } catch {
                // ignorar paquete incompleto
              }
            }
          }

          // Incorporar archivos recién agregados en corpus/originales/ que aún no estén en queue_state.json
          if (fs.existsSync(originalsRoot)) {
            for (const f of fs.readdirSync(originalsRoot, { withFileTypes: true })) {
              if (!f.isFile() || f.name === '.gitkeep') continue;
              const ext = path.extname(f.name).toLowerCase();
              if (!ALLOWED_AUDIO_EXTS.has(ext)) continue;
              if (seenFilenames.has(f.name.toLowerCase())) continue;
              const slug = f.name
                .replace(/\.[^.]+$/, '')
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '');
              byKey.set(slug || f.name, {
                songId: slug || f.name,
                packageFolder: null,
                filename: f.name,
                title: stripExtAndCleanTitle(f.name),
                artist: 'En cola local',
                album: null,
                durationSec: 0,
                key: 'E',
                scale: 'minor',
                bpm: null,
                language: 'es',
                status: 'pending',
                vocalMatchReady: false,
                integrityVerified: false,
                packageSizeMb: 0,
                completedAt: null,
              });
            }
          }

          const rank: Record<SongEntry['status'], number> = {
            ready: 0,
            preparing: 1,
            pending: 2,
            error: 3,
          };
          const songs = Array.from(byKey.values()).sort((a, b) => {
            if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
            return a.title.localeCompare(b.title, 'es', { sensitivity: 'base' });
          });

          const completedCount = songs.filter((s) => s.status === 'ready').length;
          const preparingCount = songs.filter((s) => s.status === 'preparing').length;
          const pendingCount = songs.filter((s) => s.status === 'pending').length;
          const failedCount = songs.filter((s) => s.status === 'error').length;

          res.end(
            JSON.stringify({
              schemaVersion: '1.1.0',
              updatedAt: new Date().toISOString(),
              localUploadSupported: true,
              queue: {
                status: queueStatus,
                totalDetected: songs.length,
                completed: completedCount,
                pending: pendingCount,
                inProgress: preparingCount,
                failed: failedCount,
                duplicatesSkipped,
                activeSongTitle,
                updatedAt: new Date().toISOString(),
              },
              songs,
            })
          );
          return;
        }

        // 4. Servir activos de un paquete *.rockvox en corpus/procesados/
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
        res.setHeader('Cache-Control', 'no-store');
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
