export { buildServer } from './api/app.js';
import { buildServer } from './api/app.js';

if (process.env.NODE_ENV !== 'test') {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '0.0.0.0';
  const app = buildServer({ enableBackgroundTicker: true });
  app.listen({ port, host }).then(() => {
    console.log(`[T09] Server running at http://localhost:${port}`);
  }).catch(err => {
    console.error('[T09] Failed to start server:', err);
    app.log.error(err);
    process.exit(1);
  });
}
