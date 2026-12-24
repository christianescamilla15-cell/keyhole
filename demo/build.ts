/** Puts the page together in demo/dist. It takes the same code the server runs: there is no second version to keep up. */
import { cpSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const at = (path: string): string => new URL(path, import.meta.url).pathname;
rmSync(at('dist'), { recursive: true, force: true });
cpSync(at('public'), at('dist'), { recursive: true });
await build({
  entryPoints: { app: at('src/app.ts'), engine: at('src/engine.ts') },
  outdir: at('dist'),
  bundle: true,
  format: 'esm',
  target: ['chrome137', 'firefox130', 'safari18'],
  minify: true,
  legalComments: 'none',
});
const page = "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// Only the thread where the visitor's own script runs may turn text into code, and from there nothing can go out.
const thread = "default-src 'none'; script-src 'self' 'unsafe-eval'";
const headers = (policy: string) => [
  { key: 'Content-Security-Policy', value: policy },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];
const config = {
  $schema: 'https://openapi.vercel.sh/vercel.json',
  headers: [
    { source: '/((?!engine\\.js).*)', headers: headers(page) },
    { source: '/engine.js', headers: headers(thread) },
    { source: '/fonts/(.*)', headers: [{ key: 'Cache-Control', value: 'public, max-age=604800' }] },
  ],
};
writeFileSync(at('dist/vercel.json'), `${JSON.stringify(config, null, 2)}\n`);
for (const name of ['app.js', 'engine.js']) console.log(name, `${Math.round(statSync(at(`dist/${name}`)).size / 1024)} KB`);
