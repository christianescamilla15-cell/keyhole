/** One browser for each file of tests, and what is always wrong on any page: errors, sideways scrolling and barriers. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after } from 'node:test';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';

const AXE = readFileSync(new URL('../../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');
let browser: Browser | null = null;
after(() => browser?.close());

export async function open(url: string, width = 1280, height = 860): Promise<{ page: Page; clean: () => Promise<void> }> {
  browser ??= await puppeteer.launch({
    executablePath: process.env['CHROME'] ?? '/usr/bin/google-chrome',
    args: ['--no-first-run', '--disable-gpu', ...(process.env['CI'] ? ['--no-sandbox'] : [])],
  });
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const wrong: string[] = [];
  page.on('console', (message) => void (['error', 'warn'].includes(message.type()) && wrong.push(message.text())));
  page.on('pageerror', (error) => void wrong.push(String(error)));
  await page.setViewport({ width, height });
  await page.goto(url, { waitUntil: 'load' });
  return {
    page,
    clean: async () => {
      assert.deepEqual(wrong, []);
      const sideways = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(sideways <= 0, `it scrolls sideways ${sideways}px at ${width}`);
      // In a world of its own, so the page's rules don't have to be loosened to let it in.
      const session = await page.createCDPSession();
      const { frameTree } = await session.send('Page.getFrameTree');
      const { executionContextId } = await session.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id });
      await session.send('Runtime.evaluate', { expression: AXE, contextId: executionContextId });
      const { result } = await session.send('Runtime.evaluate', {
        contextId: executionContextId,
        awaitPromise: true,
        returnByValue: true,
        expression: "axe.run().then((r) => r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`))",
      });
      assert.deepEqual(result.value, []);
    },
  };
}
