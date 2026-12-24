/**
 * The console, read once at the start. Nothing is built: the browser gets these very files with their types taken off,
 * so what an operator signs with is what is in the repository, line by line.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { extname } from 'node:path';

export interface Page {
  readonly type: string;
  readonly body: Uint8Array;
}
const SOURCE = new URL('../', import.meta.url);
const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

export function consolePages(gatewayKey: { readonly id: string; readonly publicKey: string }): ReadonlyMap<string, Page> {
  const pages = new Map<string, Page>();
  for (const name of ['index.html', 'console.css', 'favicon.svg', ...readdirSync(new URL('console/fonts/', SOURCE)).map((file) => `fonts/${file}`)]) {
    pages.set(`/console/${name}`, { type: TYPES[extname(name)] ?? 'application/octet-stream', body: readFileSync(new URL(`console/${name}`, SOURCE)) });
  }
  const follow = (url: URL): void => {
    const path = `/${url.pathname.slice(SOURCE.pathname.length)}`;
    if (pages.has(path)) return;
    const code = stripTypeScriptTypes(readFileSync(url, 'utf8'));
    pages.set(path, { type: 'text/javascript; charset=utf-8', body: new TextEncoder().encode(code) });
    for (const [, next] of code.matchAll(/^(?:import|export)\s[^;]*?from '(\.[^']+)';/gm)) follow(new URL(next as string, url));
  };
  follow(new URL('console/main.ts', SOURCE));
  pages.set('/gateway.json', { type: 'application/json', body: new TextEncoder().encode(JSON.stringify(gatewayKey)) });
  return pages;
}

export const PAGE_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'",
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};
