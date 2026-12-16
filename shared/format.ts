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

const CLAN_IMAGES = 'https://clan.akamai.steamstatic.com/images';

/** Steam announcement BBCode (or HTML) → Discord markdown, plus the images it embeds. */
export function bbcodeToMarkdown(s: string): { markdown: string; images: string[] } {
  const images: string[] = [];
  const img = (url: string) => {
    images.push(url.trim().replace('{STEAM_CLAN_IMAGE}', CLAN_IMAGES));
    return '';
  };
  const markdown = s
    .replace(/\[img(?:\s+src="([^"]+)"[^\]]*)?\]([^[]*)\[\/img\]/gi, (_, src, inner) => img(src || inner))
    .replace(/\{STEAM_CLAN_IMAGE\}\S+/g, (m) => img(m))
    .replace(/\[previewyoutube="?([\w-]+)[^\]]*\]\s*\[\/previewyoutube\]/gi, '\nhttps://youtu.be/$1\n')
    .replace(/\[h[1-6]\]([\s\S]*?)\[\/h[1-6]\]/gi, '\n### $1\n')
    .replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, '\n### $1\n')
    .replace(/\[url="?([^"\]\s]+)"?[^\]]*\]([\s\S]*?)\[\/url\]/gi, (_, u, t) => (t.trim() ? `[${t.trim()}](${u})` : u))
    .replace(/\[url\]([\s\S]*?)\[\/url\]/gi, '$1')
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
    .replace(/\[\/?(b|strong)\]|<\/?(b|strong)>/gi, '**')
    .replace(/\[\/?(i|em)\]|<\/?(i|em)>/gi, '*')
    .replace(/\[\/?u\]/gi, '__')
    .replace(/\[\/?strike\]/gi, '~~')
    .replace(/\[\*\]|<li[^>]*>/gi, '\n- ')
    .replace(/\[\/p\]|\[\/(o?list|quote|table|tr|code)\]|\[hr\]\[\/hr\]|\[hr\]|<br\s*\/?>|<\/p>|<\/li>/gi, '\n')
    // Remaining Steam tags only, by name, so markdown links like [notes](url) survive.
    .replace(/\[\/?(p|o?list|quote|table|tr|td|th|code|spoiler|noparse|hr|video|carousel|dynamiclink|expand|\/?\*)(=[^\]]*)?(\s[^\]]*)?\]/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n(- )?\s*\n(?=- )/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { markdown, images: [...new Set(images)] };
}

/** Splits on paragraph boundaries into at most `parts` chunks of <= `size` chars; the last one is cut with an ellipsis. */
export function splitText(s: string, size: number, parts: number): string[] {
  const out: string[] = [];
  let rest = s.trim();
  while (rest && out.length < parts) {
    if (rest.length <= size) {
      out.push(rest);
      rest = '';
      break;
    }
    if (out.length === parts - 1) {
      out.push(truncate(rest, size));
      rest = '';
      break;
    }
    const cut = Math.max(rest.lastIndexOf('\n\n', size), rest.lastIndexOf('\n', size));
    const at = cut > size / 2 ? cut : size;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  return out;
}

/** Discord channel name: lowercase letters, digits and single hyphens, e.g. `counter-strike-2`. */
export function channelSlug(name: string): string {
  return name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90).replace(/-+$/, '') || 'game';
}

export function normalizeName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export const steamHeader = (appId: number) =>
  `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
export const steamStore = (appId: number) => `https://store.steampowered.com/app/${appId}/`;
