/**
 * Deep-link helpers.
 *
 * Canonical URL shapes:
 *   clyzio://ride/<id>        → opens a specific ride detail
 *   clyzio://profile/<id>     → opens a public profile
 *   clyzio://invite/<code>    → opens signup prefilled with a referral code
 *   clyzio://join/<token>     → company invite (also clyzio.com/join?token=…)
 *   https://clyzio.com/<…>    → universal link equivalent (same routes)
 *
 * Keep this module pure: no React imports — it's consumed by
 * `app/_layout.tsx` which handles the `Linking` event and routes accordingly.
 */

import * as Linking from 'expo-linking';

export type DeepLinkTarget =
  | { type: 'ride'; id: string }
  | { type: 'profile'; id: string }
  | { type: 'invite'; code: string }
  | { type: 'join'; token: string }
  | { type: 'reset' }
  | { type: 'unknown'; url: string };

const APP_SCHEME = 'clyzio://';
const APP_SCHEME_NAME = APP_SCHEME.slice(0, -'://'.length);
// Canonical web host for universal links. Must match `ios.associatedDomains`
// and the Android intentFilters in app.config.ts, and the AASA /
// assetlinks.json files hosted at the domain root.
const WEB_HOST = 'clyzio.com';

type ShareTarget = Extract<DeepLinkTarget, { type: 'ride' | 'profile' | 'invite' }>;

export function buildLink(t: ShareTarget): string {
  switch (t.type) {
    case 'ride':
      return `${APP_SCHEME}ride/${t.id}`;
    case 'profile':
      return `${APP_SCHEME}profile/${t.id}`;
    case 'invite':
      return `${APP_SCHEME}invite/${t.code}`;
  }
}

export function buildWebLink(t: ShareTarget): string {
  switch (t.type) {
    case 'ride':
      return `https://${WEB_HOST}/ride/${t.id}`;
    case 'profile':
      return `https://${WEB_HOST}/profile/${t.id}`;
    case 'invite':
      return `https://${WEB_HOST}/invite/${t.code}`;
  }
}

export function parseLink(url: string): DeepLinkTarget {
  try {
    const parsed = Linking.parse(url);
    // `clyzio://ride/<id>` parses with "ride" as the HOST and only "<id>" as
    // the path, while `https://clyzio.com/ride/<id>` keeps both in the path.
    // Put the host back in front for our own scheme so both shapes match
    // (without this every custom-scheme link fell through to "unknown").
    const path =
      parsed.scheme === APP_SCHEME_NAME && parsed.hostname
        ? [parsed.hostname, parsed.path].filter(Boolean).join('/')
        : (parsed.path ?? '');
    const qp = (parsed.queryParams ?? {}) as Record<string, unknown>;
    const [head, tail] = path.split('/');
    // Password-recovery deep link has no tail (clyzio://reset-password#tokens…).
    if (head === 'reset-password') return { type: 'reset' };
    // Company invite: clyzio://join/<token> or https://clyzio.com/join?token=<token>.
    if (head === 'join') {
      const token = tail && tail.length > 0
        ? tail
        : (typeof qp.token === 'string' ? qp.token : '');
      return token ? { type: 'join', token } : { type: 'unknown', url };
    }
    if (!head || !tail) return { type: 'unknown', url };
    if (head === 'ride') return { type: 'ride', id: tail };
    if (head === 'profile') return { type: 'profile', id: tail };
    if (head === 'invite') return { type: 'invite', code: tail };
    return { type: 'unknown', url };
  } catch {
    return { type: 'unknown', url };
  }
}

/** Expo-router pathname for a deep-link target. */
export function toRoutePath(t: DeepLinkTarget): string | null {
  switch (t.type) {
    case 'ride':
      return `/trip/${t.id}`;
    case 'profile':
      return `/profile/${t.id}`;
    case 'invite':
      return `/(auth)/onboarding?ref=${encodeURIComponent(t.code)}`;
    case 'join':
      return `/join?token=${encodeURIComponent(t.token)}`;
    case 'reset':
      return `/reset-password`;
    default:
      return null;
  }
}

/**
 * Push-notification → route dispatch table.
 *
 * Notifications carry a `data` payload (set when scheduling on the server).
 * The `screen` field selects a destination; supplementary fields (rideId,
 * code, etc.) are interpolated into the route. Returns `null` for unknown
 * screens — the caller should log a Sentry breadcrumb so we can detect
 * server-side typos or out-of-date clients.
 *
 * Why a table instead of a switch: easier to extend and grep, and a single
 * source of truth shared by the cold-start + warm-start notification paths.
 */
export type NotificationData = Record<string, unknown> | null | undefined;

export function notificationToRoute(data: NotificationData): string | null {
  if (!data || typeof data !== 'object') return null;
  const screen = typeof (data as any).screen === 'string' ? (data as any).screen : null;
  if (!screen) return null;

  const rideId = typeof (data as any).rideId === 'string' ? (data as any).rideId : null;
  const matchId = typeof (data as any).matchId === 'string' ? (data as any).matchId : null;
  const code = typeof (data as any).code === 'string' ? (data as any).code : null;

  switch (screen) {
    case 'daily-commute':
      return '/daily-commute';
    case 'trip-match':
    case 'trip':
      return rideId ? `/trip/${rideId}` : null;
    // Chat push from send-message: a ride's thread lives on the trip screen;
    // a match's (before the ride exists) on the daily-commute screen.
    case 'chat':
      if (rideId) return `/trip/${rideId}?openChat=1`;
      return matchId ? `/daily-commute?openChat=${encodeURIComponent(matchId)}` : null;
    case 'rating':
      return rideId ? `/trip/${rideId}?openRating=1` : null;
    case 'invite':
      return code ? `/(auth)/onboarding?ref=${encodeURIComponent(code)}` : null;
    // The nightly "plan tomorrow's commute" nudge (daily-commute-matcher)
    // sends screen:'index'. Without this case it resolved to null and the
    // notification opened wherever the user last was.
    case 'index':
    case 'map':
      return '/(tabs)';
    case 'activity':
      return '/(tabs)/activity';
    case 'impact':
    case 'stats':
      return '/(tabs)/stats';
    // There is no top-level /notifications route — the screen lives under
    // settings.
    case 'notifications':
      return '/settings/notifications';
    default:
      return null;
  }
}

/**
 * Pushes the app already announces in-app while it's open, so a foreground
 * copy of them would only duplicate the toast: chat messages come straight
 * from the database via components/ChatWatcher.
 */
export function isAnnouncedInApp(data: NotificationData): boolean {
  return !!data && typeof data === 'object' && (data as { screen?: unknown }).screen === 'chat';
}
