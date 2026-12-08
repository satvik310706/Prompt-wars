import 'dotenv/config';
import { logger } from '../services/loggingService';
import { createApp } from './app';

const port = Number(process.env.PORT) || 8080;
const { app, ready, repo, close } = createApp();

await ready;

const server = app.listen(port, () => {
  const db = repo.getStatus();
  logger.info('Server', `AEGIS-Swarm listening on http://localhost:${port}`, {
    port,
    nodeEnv: process.env.NODE_ENV ?? 'development',
    dbDriver: db.driver,
    dbLocation: db.location,
  });
});

const shutdown = async (signal: string) => {
  logger.info('Server', `Received ${signal}, shutting down gracefully`);
  server.close(async () => {
    await close();
    process.exit(0);
  });
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
