// Manual fallback: the Worker already syncs commands itself on Discord PING and cron.
// Registers slash commands for both Guild Install and User Install contexts.
// Usage: node scripts/register-commands.ts [--guild <id>]   (guild = instant, for testing)
// Env: DISCORD_APPLICATION_ID, DISCORD_BOT_TOKEN
import { COMMANDS } from '../worker/commands.ts';

const app = process.env.DISCORD_APPLICATION_ID;
const token = process.env.DISCORD_BOT_TOKEN;
if (!app || !token) throw new Error('Set DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN');

const guild = process.argv[process.argv.indexOf('--guild') + 1];
const path = process.argv.includes('--guild') ? `/applications/${app}/guilds/${guild}/commands` : `/applications/${app}/commands`;
const res = await fetch(`https://discord.com/api/v10${path}`, {
  method: 'PUT',
  headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(COMMANDS),
});
if (!res.ok) throw new Error(`Register failed ${res.status}: ${await res.text()}`);
console.log(`Registered ${COMMANDS.length} commands ${process.argv.includes('--guild') ? `to guild ${guild}` : 'globally'}.`);
