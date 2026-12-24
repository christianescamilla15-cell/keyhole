/** The app of the trial: asks for each member it is given, the way any app would with the client. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Keyhole, KeyholeError } from '../client/index.ts';

const [url, folder] = [process.env['KEYHOLE_URL'] ?? 'http://localhost:8080', process.env['KEYHOLE_SECRETS'] ?? '.'];
const line = readFileSync(join(folder, 'env'), 'utf8').split('\n').find((l) => l.startsWith('KEYHOLE_GATEWAY_KEY=')) ?? '';
const keyhole = new Keyhole({
  url,
  id: 'app:help-desk',
  signingKey: readFileSync(join(folder, 'help-desk.key'), 'utf8').trim(),
  gatewayKey: line.slice(line.indexOf('=') + 1).trim(),
});
for (const member of process.argv.slice(2)) {
  try {
    const person = await keyhole.ask({ purpose: 'support', find: { member }, fields: ['name', 'phone', 'email'], case: 'CALL-4471' });
    process.stdout.write(`${member}  ${JSON.stringify(person)}\n`);
  } catch (error) {
    if (!(error instanceof KeyholeError)) throw error;
    process.stdout.write(`${member}  no: ${error.message}\n`);
    process.exitCode = 1;
  }
}
