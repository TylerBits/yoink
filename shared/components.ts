// Discord Components V2 builders and a validator for the limits Discord enforces.
// https://discord.com/developers/docs/components/reference

export const IS_COMPONENTS_V2 = 1 << 15; // 32768
export const EPHEMERAL = 1 << 6;

export const T = {
  ActionRow: 1,
  Button: 2,
  Section: 9,
  TextDisplay: 10,
  Thumbnail: 11,
  MediaGallery: 12,
  Separator: 14,
  Container: 17,
} as const;

export type Component = { type: number; [key: string]: unknown };

export interface Message {
  flags: number;
  components: Component[];
  embeds?: unknown[]; // legacy embed fallback only (flags without IS_COMPONENTS_V2)
  allowed_mentions: { parse?: string[]; users?: string[]; roles?: string[] };
}

export const text = (content: string): Component => ({ type: T.TextDisplay, content });

export const separator = (divider = true, spacing: 1 | 2 = 1): Component => ({ type: T.Separator, divider, spacing });

export const thumbnail = (url: string, description?: string): Component => ({
  type: T.Thumbnail,
  media: { url },
  ...(description ? { description: description.slice(0, 1024) } : {}),
});

export const section = (texts: string[], accessory: Component): Component => ({
  type: T.Section,
  components: texts.slice(0, 3).map(text),
  accessory,
});

export function gallery(items: { url: string; description?: string }[]): Component | null {
  const valid = items.filter((i) => isHttpsUrl(i.url)).slice(0, 10);
  if (!valid.length) return null;
  return {
    type: T.MediaGallery,
    items: valid.map((i) => ({ media: { url: i.url }, ...(i.description ? { description: i.description.slice(0, 1024) } : {}) })),
  };
}

export function isHttpsUrl(url: string | undefined | null): url is string {
  // Discord rejects the whole message for a bad or over-long URL.
  return !!url && url.startsWith('https://') && url.length <= 512 && !/\s/.test(url);
}

export function linkButton(label: string, url: string | undefined | null): Component | null {
  return isHttpsUrl(url) ? { type: T.Button, style: 5, label: label.slice(0, 80), url } : null;
}

export function button(customId: string, label: string, style: 1 | 2 | 3 | 4 = 2, emoji?: { id?: string; name: string }): Component {
  return { type: T.Button, style, label: label.slice(0, 80), custom_id: customId, ...(emoji ? { emoji } : {}) };
}

export function row(buttons: (Component | null)[]): Component | null {
  const valid = buttons.filter((b): b is Component => !!b).slice(0, 5);
  return valid.length ? { type: T.ActionRow, components: valid } : null;
}

export const container = (accent: number, components: (Component | null)[]): Component => ({
  type: T.Container,
  accent_color: accent,
  components: components.filter((c): c is Component => !!c),
});

export function message(components: (Component | null)[], ephemeral = false): Message {
  return {
    flags: IS_COMPONENTS_V2 | (ephemeral ? EPHEMERAL : 0),
    components: components.filter((c): c is Component => !!c),
    allowed_mentions: { parse: [] }, // third-party text never pings; callers opt in to specific users/roles
  };
}

// ---------- validation ----------

const TOP_LEVEL = new Set<number>([T.ActionRow, T.Section, T.TextDisplay, T.MediaGallery, T.Separator, T.Container]);
const IN_CONTAINER = new Set<number>([T.ActionRow, T.Section, T.TextDisplay, T.MediaGallery, T.Separator]);
const MAX_COMPONENTS = 40;
const MAX_TEXT = 4000;

/** Returns a list of problems; empty means Discord should accept it. */
export function validateMessage(msg: Message & { content?: unknown; embeds?: unknown }): string[] {
  const errors: string[] = [];
  if (!(msg.flags & IS_COMPONENTS_V2)) errors.push('flags must include IS_COMPONENTS_V2 (32768)');
  if (msg.content !== undefined || msg.embeds !== undefined) errors.push('content/embeds are not allowed with Components V2');
  if (!msg.components.length) errors.push('at least one component is required');

  let count = 0;
  let textLength = 0;

  const walk = (c: Component, allowed: Set<number>, where: string) => {
    count++;
    if (!allowed.has(c.type)) errors.push(`${where}: component type ${c.type} not allowed here`);
    switch (c.type) {
      case T.TextDisplay: {
        const content = String(c.content ?? '');
        if (!content) errors.push(`${where}: empty text display`);
        textLength += content.length;
        break;
      }
      case T.ActionRow: {
        const kids = (c.components as Component[]) ?? [];
        if (kids.length < 1 || kids.length > 5) errors.push(`${where}: action row needs 1-5 buttons`);
        kids.forEach((b, i) => walk(b, new Set([T.Button]), `${where}.row[${i}]`));
        break;
      }
      case T.Button: {
        if (!c.label || String(c.label).length > 80) errors.push(`${where}: button label must be 1-80 chars`);
        if (c.style === 5) {
          if (!isHttpsUrl(c.url as string)) errors.push(`${where}: link button needs an https url <= 512 chars`);
        } else if (!c.custom_id || String(c.custom_id).length > 100) {
          errors.push(`${where}: custom_id must be 1-100 chars`);
        }
        break;
      }
      case T.Section: {
        const kids = (c.components as Component[]) ?? [];
        if (kids.length < 1 || kids.length > 3) errors.push(`${where}: section needs 1-3 text displays`);
        kids.forEach((k, i) => walk(k, new Set([T.TextDisplay]), `${where}.text[${i}]`));
        if (!c.accessory) errors.push(`${where}: section needs an accessory`);
        else walk(c.accessory as Component, new Set([T.Thumbnail, T.Button]), `${where}.accessory`);
        break;
      }
      case T.MediaGallery: {
        const items = (c.items as unknown[]) ?? [];
        if (items.length < 1 || items.length > 10) errors.push(`${where}: media gallery needs 1-10 items`);
        break;
      }
      case T.Container: {
        const kids = (c.components as Component[]) ?? [];
        if (!kids.length) errors.push(`${where}: empty container`);
        kids.forEach((k, i) => walk(k, IN_CONTAINER, `${where}[${i}]`));
        break;
      }
    }
  };

  msg.components.forEach((c, i) => walk(c, TOP_LEVEL, `components[${i}]`));
  if (count > MAX_COMPONENTS) errors.push(`${count} components exceeds ${MAX_COMPONENTS}`);
  if (textLength > MAX_TEXT) errors.push(`${textLength} text characters exceeds ${MAX_TEXT}`);
  return errors;
}

/** Copy of a message's components with one button relabelled (for counter buttons). */
export function relabel(components: Component[], customId: string, label: string): Component[] {
  return components.map((c) => {
    if (c.type === T.Button && c.custom_id === customId) return { ...c, label };
    const out: Component = { ...c };
    if (Array.isArray(c.components)) out.components = relabel(c.components as Component[], customId, label);
    if (c.accessory) out.accessory = relabel([c.accessory as Component], customId, label)[0];
    return out;
  });
}
