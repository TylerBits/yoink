// Every card Yoink sends, built from Components V2. Alert accent colors are fixed by feed.
import { BRAND, COLOR, DEAL_DISCLOSURE } from './brand.ts';
import {
  button,
  container,
  gallery,
  linkButton,
  message,
  row,
  separator,
  text,
  type Component,
  type Message,
} from './components.ts';
import { buttonEmoji, emoji } from './emojis.ts';
import { duration, money, stamp, steamHeader, steamStore, truncate } from './format.ts';
import type { Deal, Drop, Freebie, PatchNote } from './types.ts';

export const BTN = { yoinked: 'y:yoinked', w: 'y:w', remind: 'y:remind' } as const;
export const REMIND_HOURS = 6;

const footer = (extra?: string) => text(`-# ${BRAND.footer}${extra ? ` • ${extra}` : ''}`);

const interactions = (withW: boolean) =>
  row([
    button(BTN.yoinked, 'Yoinked (0)', 3),
    button(BTN.remind, `Remind Me (${REMIND_HOURS}h)`, 2, buttonEmoji('bell')),
    withW ? button(BTN.w, 'W Deal', 1) : null,
  ]);

export function dealCard(d: Deal): Message {
  const lines = [
    `### ${emoji('deal')} ${d.name}`,
    d.badge ? `**${emoji('low')} ${d.badge}**` : '',
    `**${money(d.price, d.currency)}**${d.regular && d.regular > d.price ? ` ~~${money(d.regular, d.currency)}~~` : ''}${d.cut ? ` **-${d.cut}%**` : ''} at **${d.shop}**`,
    d.steamPrice !== null && d.shop !== 'Steam' ? `${emoji('steam')} Steam: ${money(d.steamPrice, d.currency)}` : '',
    d.low !== null ? `All-time low: ${money(d.low, d.currency)} (${d.region})` : '',
    d.voucher ? `Code: \`${d.voucher}\`` : '',
    d.expiry ? `${emoji('clock')} Ends ${stamp(d.expiry, 'f')} (${stamp(d.expiry)})` : '',
  ].filter(Boolean);
  return message([
    container(COLOR.emerald, [
      gallery([{ url: steamHeader(d.appId), description: d.name }]),
      text(lines.join('\n')),
      separator(),
      row([linkButton(`Get it on ${d.shop}`, d.url), d.shop === 'Steam' ? null : linkButton('Steam page', steamStore(d.appId))]),
      interactions(true),
      footer(DEAL_DISCLOSURE),
    ]),
  ]);
}

export function dropCard(drop: Drop, others: Drop[] = []): Message {
  const longest = Math.max(0, ...drop.rewards.map((r) => r.minutes));
  const info = [
    `### ${emoji('drop')} ${drop.game} drops are live`,
    `**${truncate(drop.name, 200)}**`,
    `${emoji('clock')} Ends ${stamp(drop.endsAt, 'f')} (${stamp(drop.endsAt)})`,
    longest ? `${emoji('watch')} Max watch time: ${duration(longest)}` : '',
    drop.channels.length
      ? `Only on: ${drop.channels.slice(0, 5).map((c) => `[${c.name}](${c.url})`).join(', ')}${drop.channels.length > 5 ? ` and ${drop.channels.length - 5} more` : ''}`
      : '',
  ].filter(Boolean);
  const shown = drop.rewards.slice(0, 10);
  const list = shown.map((r) => `- **${truncate(r.name, 80)}**${r.requirement ? ` · ${r.requirement}` : ''}`);
  if (drop.rewards.length > shown.length) list.push(`- +${drop.rewards.length - shown.length} more`);
  const parts: (Component | null)[] = [
    text(info.join('\n')),
    gallery(shown.filter((r) => r.image).map((r) => ({ url: r.image, description: `${r.name}${r.requirement ? ` (${r.requirement})` : ''}` }))),
    list.length ? text(list.join('\n')) : null,
    separator(),
    row([
      linkButton('Details', drop.detailsUrl),
      linkButton('Link Account', drop.linkUrl),
      linkButton('Drops Inventory', drop.platform === 'twitch' ? 'https://www.twitch.tv/drops/inventory' : null),
    ]),
    interactions(false),
    footer('Source: dropsalerts.com'),
  ];
  const more = others.slice(0, 8).map((o) => `- **${o.game}**: ${truncate(o.name, 60)} · ends ${stamp(o.endsAt)}`);
  return message([container(COLOR.violet, parts), more.length ? text(`**More live drops**\n${more.join('\n')}`) : null]);
}

export function patchCard(p: PatchNote, appName: string): Message {
  return message([
    container(COLOR.amber, [
      gallery([{ url: steamHeader(p.appId), description: appName }]),
      text(`### ${emoji('patch')} ${appName}: patch notes\n**${truncate(p.title, 200)}**\nPosted ${stamp(p.date * 1000, 'f')} (${stamp(p.date * 1000)})`),
      p.excerpt ? text(`>>> ${p.excerpt}`) : null,
      separator(),
      row([linkButton('Read full patch notes', p.url), linkButton('Steam page', steamStore(p.appId))]),
      footer('Official developer announcement'),
    ]),
  ]);
}

export function freebieCard(f: Freebie): Message {
  const lines = [
    `### ${emoji('free')} ${f.title}`,
    `**${f.kind === 'keep' ? '100% OFF • FREE TO KEEP' : 'FREE WEEKEND • temporary access'}**${f.worth ? ` ~~${f.worth}~~` : ''}`,
    `Platforms: ${f.platforms}`,
    f.endsAt ? `${emoji('clock')} Ends ${stamp(f.endsAt, 'f')} (${stamp(f.endsAt)})` : '',
  ].filter(Boolean);
  return message([
    container(COLOR.emerald, [
      gallery([{ url: f.image, description: f.title }]),
      text(lines.join('\n')),
      separator(),
      row([linkButton('Claim it', f.url)]),
      interactions(false),
      footer('Source: GamerPower'),
    ]),
  ]);
}

export function privacyCard(steamId: string, partial: boolean): Message {
  const what = partial ? 'Part of your Steam profile is hidden' : 'Your Steam game details and wishlist are private';
  return message(
    [
      container(COLOR.amber, [
        text(`### ${emoji('warn')} ${what}\nYoink linked \`${steamId}\` but can't see everything yet. Fix it in two steps:`),
        text(
          `1. Open **Steam → Profile → Edit Profile → Privacy Settings** and set **Game details** to **Public** (untick *Always keep my total playtime private* if you like).\n2. Run **/link-steam** again.`,
        ),
        text(`Meanwhile, **/track** any game by name and Yoink will watch it for deals and patches right away.`),
        row([linkButton('Open privacy settings', 'https://steamcommunity.com/my/edit/settings')]),
        footer(),
      ]),
    ],
    true,
  );
}

export function infoCard(body: string, ephemeral = true, accent: number = COLOR.lime): Message {
  return message([container(accent, [text(body), footer()])], ephemeral);
}
