export const BRAND = {
  name: 'Yoink',
  subtitle: 'Yoink — Steam Deals, Twitch Drops & Patches',
  footer: 'Spotted by Yoink • /deal',
} as const;

// Flip to true once direct affiliate feeds (Impact/CJ/Partnerize) are wired in.
export const AFFILIATE_MODE = false;
export const DEAL_DISCLOSURE = AFFILIATE_MODE ? 'Contains official affiliate links' : 'Official authorized stores via ITAD';

export const COLOR = {
  lime: 0xa3e635, // web + neutral cards
  charcoal: 0x0f1115,
  emerald: 0x10b981, // freebies + historical lows
  violet: 0x8b5cf6, // Twitch / Kick drops
  amber: 0xf59e0b, // official patch notes
} as const;
