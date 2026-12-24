/** Puts the page together in demo/dist. It takes the same code the server runs: there is no second version to keep up. */
import { cpSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const at = (path: string): string => new URL(path, import.meta.url).pathname;
rmSync(at('dist'), { recursive: true, force: true });
cpSync(at('public'), at('dist'), { recursive: true });
for (const folder of ['dist', 'dist/console']) cpSync(at('../src/console/fonts'), at(`${folder}/fonts`), { recursive: true });
cpSync(at('../src/console/console.css'), at('dist/console/console.css'));
// While the repository isn't public, nothing on the page leads to it: NO_SOURCE=1 node demo/build.ts
if (process.env['NO_SOURCE']) {
  const html = readFileSync(at('dist/index.html'), 'utf8');
  writeFileSync(at('dist/index.html'), html.replace(/ ?<(a|span)\b[^>]* data-source\b[^>]*>.*?<\/\1>/g, ''));
}
await build({
  entryPoints: { app: at('src/app.ts'), engine: at('src/engine.ts'), 'console/app': at('src/console-app.ts'), 'console/engine': at('src/console-engine.ts') },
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
for (const name of ['app.js', 'engine.js', 'console/app.js', 'console/engine.js']) console.log(name, `${Math.round(statSync(at(`dist/${name}`)).size / 1024)} KB`);
