import 'dotenv/config';
import express, { type Express } from 'express';
import cookieParser from 'cookie-parser';
import { ensureDatabaseInitialized } from './db.ts';
import { strictCorsMiddleware } from './security.ts';
import { createApiRouter } from './routes.ts';
import { createSimulatorRouter } from './simulators.ts';

export async function createApp(getPort: () => number = () => Number(process.env.PORT || 3000)): Promise<Express> {
  const app = express();

  // Trust reverse proxy headers in Vercel / Cloud Run / AI Studio iframe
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

  // Guarantee schema & initial simulator seed exist on the very first serverless/API request
  const ensureDbMiddleware: express.RequestHandler = async (_req, res, next) => {
    try {
      await ensureDatabaseInitialized();
      next();
    } catch (error) {
      console.error('Database initialization error:', error);
      res.status(500).json({ error: "Ma'lumotlar bazasini ishga tushirishda xatolik yuz berdi." });
    }
  };

  app.use('/sim', ensureDbMiddleware, createSimulatorRouter());
  app.use('/api', ensureDbMiddleware, createApiRouter(getPort));

  return app;
}
