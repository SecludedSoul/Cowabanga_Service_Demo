import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { env } from './lib/env';
import { errorHandler, notFoundHandler } from './lib/http';
import { adminRouter } from './routes/admin';
import { authRouter } from './routes/auth';
import { dashboardRouter } from './routes/dashboard';
import { menuPhotosRouter } from './routes/menuPhotos';
import { menusRouter } from './routes/menus';
import { ordersRouter } from './routes/orders';
import { printBridgeRouter } from './routes/printBridge';
import { shiftsRouter } from './routes/shifts';
import { stockRouter } from './routes/stock';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Railway terminates TLS in front of us
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // Railway healthcheck
  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/menus', menusRouter);
  app.use('/api/menu-photos', menuPhotosRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/shifts', shiftsRouter);
  app.use('/api/stock', stockRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/print-bridge', printBridgeRouter);
  app.use('/api', notFoundHandler);

  // Production: serve the built Vue app from the same origin (no CORS, simple LIFF setup).
  if (env.isProduction) {
    const clientDist = path.resolve(__dirname, '../../client/dist');
    if (fs.existsSync(clientDist)) {
      // The page and its version stamp are never cached, so every open or reload gets the newest bundle names.
      // (The hashed files under /assets change name with every build, so caching them for an hour is safe.)
      app.get('/version.json', (_req, res) => {
        res.set('Cache-Control', 'no-store').sendFile(path.join(clientDist, 'version.json'));
      });
      app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
      // Vue Router history mode: every non-/api GET falls back to index.html
      app.get(/^(?!\/api\/).*/, (_req, res) => {
        res.set('Cache-Control', 'no-cache').sendFile(path.join(clientDist, 'index.html'));
      });
    } else {
      console.warn(`client/dist not found at ${clientDist}; run "npm run build" first.`);
    }
  }

  app.use(errorHandler);
  return app;
}
