import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../server/app.ts';

let appPromise: ReturnType<typeof createApp> | null = null;

function getServerlessApp() {
  if (!appPromise) {
    appPromise = createApp().catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const app = await getServerlessApp();
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
