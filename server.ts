import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { ensureDatabaseInitialized } from './server/db.ts';
import { strictCorsMiddleware } from './server/security.ts';
import { createApiRouter } from './server/routes.ts';
import { createSimulatorRouter } from './server/simulators.ts';

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const app = express();

  // Trust reverse proxy headers in Cloud Run / AI Studio iframe
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '256kb' }));
  app.use(cookieParser());
  app.use(strictCorsMiddleware);

  await ensureDatabaseInitialized();

  // Built-in simulator nodes for end-to-end testing of READ_ONLY / ADMIN_CONTROL / Kill Switch
  app.use('/sim', createSimulatorRouter());

  // Central VisionCore API Gateway
  app.use('/api', createApiRouter(() => PORT));

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VisionCore Group control server listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start VisionCore server:', err);
  process.exit(1);
});
