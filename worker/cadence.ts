/** Deals + drops every 30 min; freebies + patches only on the top-of-hour run. */
export function feedsFor(scheduledTime: number): string {
  return new Date(scheduledTime).getUTCMinutes() < 30 ? 'deals drops freebies patches' : 'deals drops';
}

