import type { Message } from './components.ts';

export type Feed = 'deals' | 'drops' | 'freebies' | 'patches';
export const FEEDS: Feed[] = ['deals', 'drops', 'freebies', 'patches'];

/** An alert from the poller. The Worker hash-diffs it, then fans it out to subscribed channels. */
export interface Alert {
  feed: Feed;
  key: string; // e.g. deal:US:730, drop:<campaign id>, patch:730, free:1234
  hash: string; // content hash; unchanged hash = no alert, no D1 write
  appId?: number; // routes deals/drops/patches to guilds where someone tracks the app
  region?: string; // deals only
  hub?: boolean; // also post to the official Hub announcement channel
  hubOnly?: boolean; // Hub channel only, no server routing
  thread?: string; // thread title when the target is a Forum channel
  message: Message;
  gameKey?: string; // e.g. steam:730, mc:java: also posted to that game's hub channel, which servers Follow
  hubParts?: Message[]; // longer multi-message version for the hub channel (default: [message])
}

/** Queue message: one Discord post, or one chunk (<=100 games) of a large Steam library to store. */
export type QueueMsg = PostMsg | LibraryMsg;
export interface LibraryMsg {
  kind: 'library';
  discordId: string;
  games: { appid: number; name?: string | null }[];
}
export interface PostMsg {
  kind?: 'post';
  channelId: string;
  forum?: boolean;
  thread?: string;
  crosspost?: boolean;
  replyTo?: string;
  message: Message;
  more?: Message[]; // follow-up parts, posted (and crossposted) in order after `message`
}

/** GET /sync/tracked */
export interface TrackedApp {
  app_id: number;
  name: string | null;
  deal: number; // 1 when on a wishlist or /track
  patch: number; // 1 when owned or /track
  users: number;
}
/** A game with a hub Announcement channel that servers can Follow. */
export interface HubGame {
  game_key: string;
  app_id: number | null;
  name: string;
  followers: number;
}
export interface TrackedState {
  regions: string[];
  linkedUsers: number;
  apps: TrackedApp[];
  hub: HubGame[];
  hubUseLegacyEmbeds?: boolean; // HUB_USE_LEGACY_EMBEDS in wrangler.toml, if V2 posts don't survive crossposting
}

export type Badge = 'NEW HISTORICAL LOW' | 'MATCHES HISTORICAL LOW' | 'NEAR LOW';

export interface Deal {
  appId: number;
  name: string;
  region: string;
  shop: string;
  url: string;
  price: number;
  regular: number | null;
  cut: number;
  currency: string;
  low: number | null;
  steamPrice: number | null;
  badge: Badge | null;
  voucher: string | null;
  since: string | null; // deal start, so a new sale at the same price still alerts
  expiry: string | null;
}

export interface DropReward {
  name: string;
  image: string;
  requirement: string;
  minutes: number;
}

export interface Drop {
  id: string;
  platform: 'twitch' | 'kick';
  game: string;
  name: string;
  endsAt: string;
  detailsUrl: string | null;
  linkUrl: string | null;
  channels: { name: string; url: string }[];
  rewards: DropReward[];
}

export interface Freebie {
  id: number;
  title: string;
  kind: 'keep' | 'temporary';
  platforms: string;
  worth: string | null;
  image: string;
  url: string;
  endsAt: string | null;
}

export interface PatchNote {
  gid: string;
  appId: number | null; // null for non-Steam sources
  title: string;
  url: string;
  date: number; // unix seconds
  excerpt: string;
  body: string; // Discord markdown
  images: string[];
  image?: string; // header art; Steam header when absent
  patch: boolean; // tagged/titled as patch notes (vs. other official news)
}

export interface Snapshot<T> {
  updatedAt: string;
  data: T;
}

export interface Telemetry {
  gamesTracked: number;
  activeDrops: number;
  dealsSpotted: number;
  freebies: number;
  updatedAt: string;
}
