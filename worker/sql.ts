// Multi-row INSERTs kept far below D1's 100-bound-parameter limit.
export const MAX_ROWS_PER_INSERT = 20;

/** `INSERT ... VALUES (?,?),(?,?) <suffix>` statements, at most 20 rows each. */
export function chunkedInsert(head: string, columns: number, rows: unknown[][], suffix = ''): { sql: string; params: unknown[] }[] {
  const out: { sql: string; params: unknown[] }[] = [];
  const tuple = `(${Array(columns).fill('?').join(', ')})`;
  for (let i = 0; i < rows.length; i += MAX_ROWS_PER_INSERT) {
    const chunk = rows.slice(i, i + MAX_ROWS_PER_INSERT);
    out.push({ sql: `${head} VALUES ${chunk.map(() => tuple).join(', ')} ${suffix}`.trim(), params: chunk.flat() });
  }
  return out;
}

/** Rows for one user's games: tracked_apps names + user_tracked_games links. */
export function gameInserts(discordId: string, games: { appid: number; name?: string | null }[], source: 'owned' | 'wishlist') {
  return [
    ...chunkedInsert(
      'INSERT INTO tracked_apps (app_id, name)',
      2,
      games.map((g) => [g.appid, g.name ?? null]),
      'ON CONFLICT (app_id) DO UPDATE SET name = COALESCE(excluded.name, tracked_apps.name)',
    ),
    ...chunkedInsert(
      'INSERT OR IGNORE INTO user_tracked_games (discord_id, app_id, source)',
      3,
      games.map((g) => [discordId, g.appid, source]),
    ),
  ];
}
