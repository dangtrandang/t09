export { buildServer } from './api/app.js';
import { buildServer } from './api/app.js';

if (process.env.NODE_ENV !== 'test') {
  const app = buildServer({ enableBackgroundTicker: true });
  app.listen({ port: Number(process.env.PORT ?? 3000), host: process.env.HOST ?? '0.0.0.0' }).catch(err => {
    app.log.error(err);
    process.exit(1);
  });
}
