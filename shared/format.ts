/** `$23.99 USD`: symbol plus explicit ISO code, so regional prices are never ambiguous. */
export function money(amount: number, currency: string): string {
  const code = currency.toUpperCase();
  try {
    const s = new Intl.NumberFormat('en-US', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).format(amount);
    return `${s} ${code}`;
  } catch {
    return `${amount.toFixed(2)} ${code}`;
  }
}

/** Discord dynamic timestamp, e.g. `<t:1700000000:R>`. */
export function stamp(when: Date | string | number, style: 'R' | 'f' | 'F' | 'd' | 't' = 'R'): string {
  return `<t:${Math.floor(new Date(when).getTime() / 1000)}:${style}>`;
}

export function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h}h` : '', m ? `${m}m` : ''].filter(Boolean).join(' ') || '0m';
}

export function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

/** Two-letter region, or null. */
export function parseRegion(input: string | undefined | null): string | null {
  const r = (input ?? '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(r) ? r : null;
}

/** `en-GB` → `GB`; languages without a country fall back to US. */
export function regionFromLocale(locale: string | undefined): string {
  return parseRegion(locale?.split('-')[1]) ?? 'US';
}

/** Steam store text: strip BBCode/HTML and collapse whitespace. */
export function plainText(s: string): string {
  return s
    .replace(/\{STEAM_CLAN_IMAGE\}\S*/g, '')
    .replace(/\[\/?[a-z0-9*]+(=[^\]]*)?\]/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export const steamHeader = (appId: number) =>
  `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
export const steamStore = (appId: number) => `https://store.steampowered.com/app/${appId}/`;
