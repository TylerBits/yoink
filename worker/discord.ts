import type { Message } from '../shared/components.ts';
import type { Env } from './env.ts';

const API = 'https://discord.com/api/v10';

export function discord(env: Env, method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': `DiscordBot (https://github.com/${env.GITHUB_REPO}, 1.0)`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Completes a deferred (type 5) interaction. Webhook token auth, no bot token needed. */
export function editOriginal(env: Env, token: string, msg: Message): Promise<Response> {
  return fetch(`${API}/webhooks/${env.DISCORD_APPLICATION_ID}/${token}/messages/@original`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(msg),
  });
}
