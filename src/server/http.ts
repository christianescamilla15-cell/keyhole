import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Message, Reply } from '../core/channel.ts';
import { CONTROL } from '../core/control.ts';
import { ASK, PUT } from '../core/gateway.ts';
import type { Metrics } from './metrics.ts';
import { type Page, PAGE_HEADERS } from './pages.ts';

export interface Doors {
  readonly authority: string;
  readonly handle: (message: Message) => Promise<Reply>;
  readonly metrics: Metrics;
  readonly log: (line: Record<string, unknown>) => void;
  /** What can be read with a browser. Only the operators' door has any. */
  readonly pages?: ReadonlyMap<string, Page>;
}
const NO: Reply = { status: 401, body: new TextEncoder().encode('{"error":"not accepted"}') };

function read(request: IncomingMessage, most: number): Promise<Uint8Array<ArrayBuffer> | null> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    request.on('data', (part: Buffer) => {
      size += part.length;
      if (size > most) {
        resolve(null);
        request.destroy();
      } else parts.push(part);
    });
    request.on('end', () => resolve(new Uint8Array(Buffer.concat(parts))));
    request.on('error', reject);
  });
}

function send(response: ServerResponse, status: number, type: string, body: Uint8Array | string, more: Readonly<Record<string, string>> = {}): void {
  response.writeHead(status, {
    'content-type': type,
    'content-length': Buffer.byteLength(body as string),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...more,
  });
  response.end(body);
}

/** Apps on one port and operators on another, so the network can keep them apart. */
export function listen(doors: Doors, paths: readonly string[], most: number): Server {
  const server = createServer(
    // A client that opens a connection and says nothing doesn't get to keep it.
    { headersTimeout: 5_000, requestTimeout: 10_000, keepAliveTimeout: 30_000, maxHeaderSize: 8 * 1024 },
    async (request, response) => {
      const started = performance.now();
      try {
        const path = request.url ?? '';
        if (request.method === 'GET' && doors.pages) {
          if (path === '/') return void response.writeHead(302, { location: '/console/' }).end();
          const page = doors.pages.get(path === '/console/' ? '/console/index.html' : path);
          if (page) return send(response, 200, page.type, page.body, PAGE_HEADERS);
        }
        if (request.method !== 'POST' || !paths.includes(path)) return send(response, 404, 'application/json', '{"error":"not found"}');
        const body = await read(request, most);
        if (!body) return;
        const headers: Record<string, string | undefined> = {};
        // A header sent twice arrives as a list or joined with a comma. Either way it isn't what was signed.
        for (const [name, value] of Object.entries(request.headers)) if (typeof value === 'string') headers[name] = value;
        const reply = (await doors.handle({ method: 'POST', authority: request.headers.host ?? '', path, body, headers })) ?? NO;
        send(response, reply.status, reply.status === 401 ? 'application/json' : 'application/octet-stream', reply.body);
      } catch (error) {
        // The message may carry something of someone's. What is written down is its kind and where it came from.
        const { name, code, stack } = error as NodeJS.ErrnoException;
        doors.log({ level: 'error', what: 'failed', error: name, code, at: stack?.split('\n')[1]?.trim() });
        if (!response.headersSent) send(response, 503, 'application/json', '{"error":"unavailable"}');
      } finally {
        doors.metrics.time((performance.now() - started) / 1000);
      }
    },
  );
  server.maxConnections = 1_000;
  return server;
}

/** For whoever watches the gateway: alive, ready and counting. No secrets, no people. */
export function listenHealth(ready: () => Promise<boolean>, metrics: Metrics): Server {
  return createServer(async (request, response) => {
    if (request.url === '/healthz') return send(response, 200, 'text/plain', 'ok');
    if (request.url === '/metrics') return send(response, 200, 'text/plain; version=0.0.4', metrics.text());
    if (request.url === '/readyz') {
      const good = await ready().catch(() => false);
      return send(response, good ? 200 : 503, 'text/plain', good ? 'ready' : 'not ready');
    }
    return send(response, 404, 'text/plain', 'not found');
  });
}
export const APP_PATHS = [ASK, PUT] as const;
export const CONTROL_PATHS = [CONTROL] as const;
