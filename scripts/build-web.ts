// Writes web/samples.json from the real card builders, so the site preview is the bot's exact payloads.
import { writeFileSync } from 'node:fs';
import { validateMessage } from '../shared/components.ts';
import { sampleMessages } from '../shared/samples.ts';

const samples = sampleMessages();
for (const [name, msg] of Object.entries(samples)) {
  const errors = validateMessage(msg);
  if (errors.length) throw new Error(`${name}: ${errors.join('; ')}`);
}
writeFileSync(new URL('../web/samples.json', import.meta.url), JSON.stringify(samples, null, 2) + '\n');
console.log(`web/samples.json: ${Object.keys(samples).join(', ')}`);
