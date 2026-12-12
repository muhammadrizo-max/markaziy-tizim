import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import { createApp } from './server/app.ts';

const PORT = Number(process.env.PORT || 3000);
const isVercel = Boolean(process.env.VERCEL);

async function bootstrapLocalServer() {
  const app = await createApp(() => PORT);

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

if (!isVercel) {
  bootstrapLocalServer().catch((err) => {
    console.error('Failed to start VisionCore server:', err);
    process.exit(1);
  });
}

export { createApp };
