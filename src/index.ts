import Fastify from 'fastify';
import { loadAndValidateAllConfigs } from './config/loader.js';

export function buildServer() {
  const configs = loadAndValidateAllConfigs();
  const app = Fastify({ logger: true });
  app.get('/health', async () => ({ status: 'ok', configsLoaded: Object.keys(configs).length, version: process.env.npm_package_version ?? '0.1.0' }));
  return app;
}
if (process.env.NODE_ENV !== 'test') {
  const app = buildServer();
  app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' }).catch(err => { app.log.error(err); process.exit(1); });
}
