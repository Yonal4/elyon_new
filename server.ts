import path from 'node:path';
import express from 'express';
import { env } from './server/config/env';
import { apiLimiter, corsMiddleware, sanitizeRequest, securityHeaders } from './server/middleware/security';
import { authRouter } from './server/routes/auth';
import { catalogRouter } from './server/routes/catalog';
import { cmsRouter } from './server/routes/cms';
import { commerceRouter } from './server/routes/commerce';
import { createLegacyMediaRouter, mediaRouter } from './server/routes/media';
import { paymentsRouter } from './server/routes/payments';
import { publicRouter } from './server/routes/public';

export async function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(securityHeaders);
  app.use(corsMiddleware);

  // Serve legacy /media/* files or redirect to migrated R2 keys; always return 404 JSON when missing
  app.use('/media', createLegacyMediaRouter());

  app.use('/api', apiLimiter);

  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as express.Request).rawBody = buf;
      },
    }),
  );
  app.use(
    express.urlencoded({
      extended: false,
      limit: '256kb',
      verify: (req, _res, buf) => {
        (req as express.Request).rawBody = buf;
      },
    }),
  );
  app.use(sanitizeRequest);

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1', catalogRouter);
  app.use('/api/v1', commerceRouter);
  app.use('/api/v1', cmsRouter);
  app.use('/api/v1', mediaRouter);
  app.use('/api/v1', paymentsRouter);
  app.use('/api/v1', publicRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ code: 'not_found', message: 'Endpoint not found.' });
  });

  // Ensure API parser/payload errors always return structured JSON rather than HTML
  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const parsed = err as { type?: string; status?: number; message?: string };
    if (parsed.type === 'entity.too.large' || parsed.status === 413) {
      res.status(413).json({ code: 'payload_too_large', message: 'Request payload is too large.' });
      return;
    }
    res.status(parsed.status || 400).json({
      code: 'bad_request',
      message: parsed.message || 'Invalid request.',
    });
  });

  if (!env.isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true, host: '0.0.0.0', port: env.port, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

const isEntry = process.argv[1]?.endsWith('server.ts') || process.argv[1]?.endsWith('server.js');
if (isEntry) {
  createApp()
    .then((app) => {
      app.listen(env.port, '0.0.0.0', () => {
        console.log(`ELYON VOSS server listening on http://0.0.0.0:${env.port}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
