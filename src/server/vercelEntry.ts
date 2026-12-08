import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from './app';

let cached: ReturnType<typeof createApp> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    if (!cached) {
      cached = createApp();
    }
    await cached.ready;
    cached.app(req, res);
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        error: 'Server initialization failed',
      })
    );
  }
}
