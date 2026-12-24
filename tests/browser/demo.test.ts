/** The page as it is published, with the headers it is published with. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname } from 'node:path';
import { after, before, test } from 'node:test';
import type { Page } from 'puppeteer-core';
import { open } from './browser.ts';

const root = new URL('../../demo/', import.meta.url);
const TYPES: Readonly<Record<string, string>> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
let site = process.env['SITE'] ?? '';
let server: Server | null = null;
after(() => server?.close());
before(async () => {
  if (site) return; // Against the published one.
  execFileSync(process.execPath, [new URL('build.ts', root).pathname]);
  const { headers } = JSON.parse(readFileSync(new URL('dist/vercel.json', root), 'utf8')) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
  server = createServer((request, response) => {
    const { pathname } = new URL(request.url!, 'http://x');
    const file = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
    for (const rule of headers) if (new RegExp(`^${rule.source}$`).test(pathname)) for (const { key, value } of rule.headers) response.setHeader(key, value);
    try {
      const body = readFileSync(new URL(`dist${file}`, root));
      response.setHeader('content-type', TYPES[extname(file)] ?? 'text/plain');
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  site = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

const free = (page: Page): Promise<unknown> =>
  page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#ways button')!.disabled, { timeout: 30_000 });
const settled = (page: Page): Promise<unknown> =>
  page.waitForFunction(() => ['usual', 'keyhole'].every((side) => document.querySelector(`#${side} .end`)?.textContent), { timeout: 30_000 });
const ends = (page: Page): Promise<string[]> =>
  page.evaluate(() => ['usual', 'keyhole'].map((side) => [...document.querySelectorAll(`#${side} .count, #${side} .end`)].map((node) => node.textContent).join(' ')));

test('each way in ends as the page says it does', async () => {
  const { page, clean } = await open(`${site}/?lang=en`);
  const all = 'You took 1,000 of 1,000';
  const nobody = 'You took nobody';
  const expected: Record<string, [string, RegExp]> = {
    dump: [all, /^You took (\d+ of 1,000|one person) (That key can’t read more than 20 people an hour|The last person was a decoy)/],
    forgotten: [all, new RegExp(`^${nobody} It ended after 90 days`)],
    nosy: ['You took one person', new RegExp(`^${nobody} A help desk doesn’t see`)],
    forge: [all, new RegExp(`^${nobody} 260 forged signatures`)],
    replay: ['You took one person', new RegExp(`^${nobody} Each question works only once`)],
    backup: [all, new RegExp(`^${nobody} It’s noise`)],
    cover: ['You took one person', /^You took one person With your line gone it no longer adds up/],
    insider: [all, new RegExp(`^${nobody} Opening something takes two people`)],
    slow: [all, /^You took (\d+ of 1,000|one person) (On day \d+, the last person was a decoy|It reached the (day|month)’s limit)/],
  };
  for (const [id, [usual, keyhole]] of Object.entries(expected)) {
    await free(page);
    await page.click(`[data-way='${id}']`);
    await free(page);
    await settled(page);
    const [first, second] = await ends(page);
    assert.ok(first!.startsWith(usual), `${id}: ${first}`);
    assert.match(second!, keyhole, id);
  }
  await clean();
});

test('a script of one’s own runs, can’t reach the network, and can be stopped', async () => {
  const { page } = await open(`${site}/?lang=es`, 390, 844);
  const run = async (code: string): Promise<void> => {
    await free(page);
    await page.$eval('#script', (box, text) => ((box as HTMLTextAreaElement).value = text), code);
    await page.click('#run');
  };
  await run("log(await fetch('https://example.com').then(() => 'salió', () => 'no salió')); log(typeof document)");
  await page.waitForFunction(() => document.querySelector('#log')!.textContent!.includes('undefined'));
  assert.equal(await page.$eval('#log', (log) => log.textContent), 'no salió\nundefined\n');
  await run('await ask(people[0]); while (true) {}');
  await page.waitForSelector('#stop:not([hidden])');
  await page.click('#stop');
  await free(page);
  assert.match((await ends(page))[1]!, /^(Te llevaste a una persona|No te llevaste a nadie)/);
});

test('the console: the price is seen before approving, and it takes the other one', async () => {
  const { page, clean } = await open(`${site}/console/?lang=es`, 1100, 860);
  await page.waitForSelector('.waiting .approve');
  const waiting = (): Promise<string> => page.$eval('.waiting', (node) => (node as HTMLElement).innerText.replace(/\s+/g, ' '));
  assert.match(await waiting(), /app:help-desk 60 hoy, al día .* 2,000 al día, después .* ve nombre completo, teléfono, diagnóstico/);
  if (process.env['KEYHOLE_SHOTS']) await page.screenshot({ path: `${process.env['KEYHOLE_SHOTS']}/demo_consola.png`, fullPage: true });
  await clean();
  await page.click('.roles button:last-child');
  await page.waitForFunction(() => !document.querySelector('.waiting .approve'));
  assert.match(await waiting(), /La propusiste tú/);
  await page.click('.roles button:first-child');
  // Withdrawing one's own looks the same to a selector: only "approve" says that the other person is in.
  await page.waitForSelector('.waiting .approve');
  await page.click('.waiting .reject');
  await page.waitForFunction(() => document.querySelector('.waiting')!.textContent!.includes('Nada pendiente'));
  if (process.env['KEYHOLE_SHOTS']) await page.screenshot({ path: `${process.env['KEYHOLE_SHOTS']}/demo_consola_2.png`, fullPage: true });
});
