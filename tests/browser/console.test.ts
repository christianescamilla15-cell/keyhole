/** Two operators, each at their own browser, against the real server. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { ElementHandle, Page } from 'puppeteer-core';
import { toBase64Url } from '../../src/core/bytes.ts';
import { found, generateSigner, MONTH } from '../../src/core/index.ts';
import { SAMPLE_POLICY } from '../../src/sample/policy.ts';
import { createSecrets, FolderMasterKeys } from '../../src/server/keys.ts';
import { serve } from '../../src/server/serve.ts';
import { migrate, PostgresStore } from '../../src/store/postgres.ts';
import { database } from '../pg/database.ts';
import { open } from './browser.ts';

const folder = mkdtempSync(join(tmpdir(), 'keyhole-console-'));
after(() => rmSync(folder, { recursive: true }));

const enter = async (page: Page, id: string, keep: boolean): Promise<void> => {
  await page.waitForSelector('#door form');
  await page.$eval('#door [name=id]', (input, value) => ((input as HTMLInputElement).value = value), id);
  await (await page.$('#door [name=key]') as ElementHandle<HTMLInputElement>).uploadFile(join(folder, `${id.slice(3)}.key`));
  if (keep) await page.click('#door [name=keep]');
  await page.click('#door [type=submit]');
  await page.waitForSelector('.desk');
};
const text = (page: Page, selector: string): Promise<string> => page.$eval(selector, (node) => (node as HTMLElement).innerText.replace(/\s+/g, ' ').trim());
const says = async (page: Page, words: string): Promise<void> => {
  await page
    .waitForFunction((wanted) => (document.querySelector('#desk') as HTMLElement).innerText.replace(/\s+/g, ' ').includes(wanted), { timeout: 4_000 }, words)
    .catch(async () => assert.fail(`it never said “${words}”, but: ${await text(page, '#desk')}`));
};

test('one proposes, the other sees the price and approves, and either one stops it', async () => {
  const { url } = await database();
  const store = new PostgresStore(url);
  await migrate(url);
  const people = await Promise.all(['iris', 'omar'].map(async (name) => ({ name, ...(await generateSigner()) })));
  for (const { name, rawPrivate } of people) writeFileSync(join(folder, `${name}.key`), toBase64Url(rawPrivate));
  const operators = people.map(({ name, publicKey }) => ({ id: `op:${name}`, name: `${name.charAt(0).toUpperCase()}${name.slice(1)}`, publicKey: toBase64Url(publicKey) }));
  await found(store, new FolderMasterKeys(join(folder, 'secrets', 'periods')), SAMPLE_POLICY, operators, Date.now());
  await createSecrets(join(folder, 'secrets'));
  await store.close();
  const port = 22000 + (process.pid % 20000);
  const running = await serve({
    database: url,
    secrets: join(folder, 'secrets'),
    authority: 'apps.example',
    controlAuthority: `127.0.0.1:${port}`,
    host: '127.0.0.1',
    port: 0,
    controlPort: port,
    healthPort: 0,
    checkpointEveryMs: MONTH / 100,
    log: () => undefined,
  });
  after(() => running.close());
  const home = `http://127.0.0.1:${port}/`;

  const { page: iris, clean: irisClean } = await open(`${home}console/`);
  await iris.waitForSelector('#door form');
  await irisClean();
  await iris.$eval('#language', (button) => button.textContent === 'English' && (button as HTMLElement).click());
  await enter(iris, 'op:iris', true);
  assert.match(await text(iris, '.waiting'), /Nothing pending/);
  await iris.type('.propose [name=app]', 'help-desk');
  await iris.focus('.propose [name=id]');
  await iris.keyboard.press('End');
  await iris.keyboard.type('help-desk');
  await iris.type('.propose [name=publicKey]', toBase64Url((await generateSigner()).publicKey));
  await iris.click('.propose [value=support]');
  await iris.click('.propose [value=emergency]');
  await iris.click('.propose [type=submit]');
  await says(iris, 'Someone else has to approve it now.');
  assert.equal(await iris.$('.waiting .approve'), null, 'whoever proposes can’t even try to approve');
  await irisClean();

  const { page: omar, clean: omarClean } = await open(home, 390, 844);
  await omar.$eval('#language', (button) => button.textContent === 'English' && (button as HTMLElement).click());
  await enter(omar, 'op:omar', false);
  const waiting = await text(omar, '.waiting');
  assert.match(waiting, /Give “help-desk” the key app:help-desk for 30 days, for «support», «emergency»/);
  assert.match(waiting, /Iris, under 1 min ago/);
  assert.match(waiting, /nothing a day, now 65 a day, after/);
  assert.match(waiting, /two versions of the same field: phone: clear \+ last4/);
  await omarClean();
  await omar.click('.waiting .approve');
  await says(omar, 'Approved.');
  assert.match(await text(omar, '[data-key="app:help-desk"]'), /support: 20 an hour, and 600 in 30 days; sees full name and part of email, phone/);
  await omar.click('[data-key="app:help-desk"] .stop');
  await says(omar, 'Stopped. Opening it again takes two people.');
  assert.match(await text(omar, '[data-key="app:help-desk"]'), /nothing if stolen app:help-desk Stopped by an operator/);
  assert.match(await text(omar, '.recent'), /Omar stopped app:help-desk .*Omar approved: give “help-desk”.*Iris proposed: give “help-desk”/);
  await omarClean();

  // The next day, on the browser that was told to remember: the key works, and nobody can take it out.
  await iris.reload();
  await iris.waitForSelector('.known button');
  assert.match(await text(iris, '.known'), /Come in as op:iris/);
  const taken = await iris.evaluate(
    () =>
      new Promise((resolve) => {
        const opening = indexedDB.open('keyhole');
        opening.onsuccess = () => {
          const asked = opening.result.transaction('me').objectStore('me').get('me');
          asked.onsuccess = () => void crypto.subtle.exportKey('pkcs8', (asked.result as { signer: CryptoKey }).signer).then(() => resolve('it came out'), (error: Error) => resolve(error.name));
        };
      }),
  );
  assert.equal(taken, 'InvalidAccessError');
  await iris.click('.known button');
  await iris.waitForSelector('.desk');
  await iris.click('[data-key="app:help-desk"] .choose button');
  await says(iris, 'Someone else has to approve it now.');
  assert.match(await text(iris, '.waiting'), /Open app:help-desk again/);

  // Someone who isn't an operator, with a key that is perfectly good.
  const { page: stranger } = await open(home);
  writeFileSync(join(folder, 'eva.key'), toBase64Url((await generateSigner()).rawPrivate));
  await stranger.waitForSelector('#door form');
  await stranger.$eval('#door [name=id]', (input) => ((input as HTMLInputElement).value = 'op:iris'));
  await (await stranger.$('#door [name=key]') as ElementHandle<HTMLInputElement>).uploadFile(join(folder, 'eva.key'));
  await stranger.click('#door [type=submit]');
  await stranger.waitForFunction(() => document.querySelector('#said.bad')?.textContent);
  assert.equal(await stranger.$('.desk'), null);
  if (process.env['KEYHOLE_SHOTS']) {
    await iris.screenshot({ path: `${process.env['KEYHOLE_SHOTS']}/consola_iris.png` });
    await omar.screenshot({ path: `${process.env['KEYHOLE_SHOTS']}/consola_omar.png`, fullPage: true });
    await stranger.screenshot({ path: `${process.env['KEYHOLE_SHOTS']}/consola_puerta.png` });
  }
});
