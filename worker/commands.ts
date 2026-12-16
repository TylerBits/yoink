// Slash command definitions. Registered by scripts/register-commands.ts.
const STRING = 3;
const CHANNEL = 7;
const ROLE = 8;

const GUILD_INSTALL = 0;
const USER_INSTALL = 1;
const ANYWHERE = { integration_types: [GUILD_INSTALL, USER_INSTALL], contexts: [0, 1, 2] };
const SERVER_ONLY = { integration_types: [GUILD_INSTALL], contexts: [0] };

const game = (description: string, required = true) => ({ type: STRING, name: 'game', description, required, autocomplete: true });
const region = { type: STRING, name: 'region', description: 'Two-letter country code for prices, e.g. US, GB, NZ', min_length: 2, max_length: 2 };

export const COMMANDS = [
  { name: 'deal', description: 'Best official-store price for a game, against its historical low', options: [game('Game to look up')], ...ANYWHERE },
  { name: 'drops', description: 'Live Twitch drops for your Steam games, or one game', options: [{ type: STRING, name: 'game', description: 'Game name (optional)' }], ...ANYWHERE },
  { name: 'patch', description: 'Latest official patch notes for a game', options: [game('Game to look up')], ...ANYWHERE },
  {
    name: 'link-steam',
    description: 'Link your Steam profile so Yoink watches your wishlist and library',
    options: [{ type: STRING, name: 'profile', description: 'Profile URL, custom URL name, or SteamID64', required: true }, region],
    ...ANYWHERE,
  },
  { name: 'unlink-steam', description: 'Unlink Steam and permanently delete everything Yoink stores about you', ...ANYWHERE },
  { name: 'track', description: 'Watch a game for deals and patches', options: [game('Game to track')], ...ANYWHERE },
  { name: 'untrack', description: 'Stop watching a game', options: [game('Game to stop tracking')], ...ANYWHERE },
  {
    name: 'follow',
    description: "Get a game's official updates in a channel (via Discord's Follow, like an announcement channel)",
    default_member_permissions: String(1 << 5), // Manage Server
    options: [
      game('Game to follow'),
      { type: CHANNEL, name: 'channel', description: 'Text channel for the updates', required: true, channel_types: [0] },
    ],
    ...SERVER_ONLY,
  },
  {
    name: 'unfollow',
    description: "Stop a game's updates in this server",
    default_member_permissions: String(1 << 5),
    options: [game('Game to stop following'), { type: CHANNEL, name: 'channel', description: 'Only this channel (default: all)', channel_types: [0] }],
    ...SERVER_ONLY,
  },
  {
    name: 'setup',
    description: 'Choose where this server gets Yoink alerts',
    default_member_permissions: String(1 << 5), // Manage Server
    options: [
      {
        type: STRING,
        name: 'feed',
        description: 'Which alerts',
        choices: ['deals', 'drops', 'freebies', 'patches'].map((f) => ({ name: f, value: f })),
      },
      { type: CHANNEL, name: 'channel', description: 'Text, Announcement or Forum channel (leave empty to turn the feed off)', channel_types: [0, 5, 15] },
      { type: ROLE, name: 'role', description: 'Role to ping (must be mentionable)' },
      { ...region, description: 'Server price region, e.g. US, GB, NZ' },
    ],
    ...SERVER_ONLY,
  },
];
