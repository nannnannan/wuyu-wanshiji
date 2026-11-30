import { getRequestListener, RequestError } from '@hono/node-server';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { apiError } from '../http/index.ts';

export const SERVER_HOST = '127.0.0.1';
export const DEFAULT_PORT = 3721;

export function serverPort(env: NodeJS.ProcessEnv = process.env): number {
  const override = (env.WUYU_PORT ?? env.PORT)?.trim();
  if (!override) return DEFAULT_PORT;
  const port = Number(override);
  if (!/^\d+$/u.test(override) || !Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('WUYU_PORT must be an integer from 1 to 65535');
  }
  return port;
}

export async function listenLoopback(fetch: (request: Request) => Response | Promise<Response>, port: number): Promise<Server> {
  const server = createServer(getRequestListener(fetch, {
    hostname: SERVER_HOST,
    overrideGlobalObjects: false,
    errorHandler: (cause) => {
      const { body, status } = apiError(cause instanceof RequestError ? 'INVALID_REQUEST' : 'INTERNAL_ERROR');
      return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
    },
  }));
  server.requestTimeout = 0;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, SERVER_HOST, () => { server.off('error', reject); resolve(); });
  });
  return server;
}
