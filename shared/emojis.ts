// Discord Application-Owned Emojis. Upload in Developer Portal → your app → Emojis, then paste each ID here.
// Until an ID is set, the plain fallback symbol is used.
const EMOJIS = {
  deal: { id: '', fallback: '🏷️' },
  low: { id: '', fallback: '📉' },
  free: { id: '', fallback: '🎁' },
  drop: { id: '', fallback: '🎮' },
  patch: { id: '', fallback: '🛠️' },
  clock: { id: '', fallback: '⏳' },
  watch: { id: '', fallback: '⏱️' },
  bell: { id: '', fallback: '🔔' },
  steam: { id: '', fallback: '🖥️' },
  warn: { id: '', fallback: '⚠️' },
} satisfies Record<string, { id: string; fallback: string }>;

export type EmojiName = keyof typeof EMOJIS;

/** Inline form for text. */
export function emoji(name: EmojiName): string {
  const e = EMOJIS[name];
  return e.id ? `<:${name}:${e.id}>` : e.fallback;
}

/** Button `emoji` field. */
export function buttonEmoji(name: EmojiName): { id?: string; name: string } {
  const e = EMOJIS[name];
  return e.id ? { id: e.id, name } : { name: e.fallback };
}
