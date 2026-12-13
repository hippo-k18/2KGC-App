/**
 * Push notifications (T562): the parts the app, the two websites and the rules
 * tests all agree on. Pure, no Firebase import.
 *
 * ── Where tokens live ──────────────────────────────────────────────────────
 *
 * `users/{uid}/pushTokens/{deviceId}`, one document per installed app. The
 * device id is minted by the app on first run and kept on the phone, so a token
 * that rotates overwrites its own document instead of leaving the old one
 * behind. Under the user document so account deletion's `recursiveDelete`
 * removes it with everything else, and so the rules can say "your own only"
 * with the path alone.
 *
 * The token is the raw APNs device token (hex) on iOS, from expo-notifications'
 * `getDevicePushTokenAsync`, sent straight to Apple by the server. There is no
 * Expo push service in the path. On Android it is the FCM registration token,
 * and the server only uses it when `PUSH_FCM=1` (Android is not shipped yet).
 *
 * `users/{uid}/fcmTokens` is the older, never-written shape. Nothing writes
 * or reads it any more.
 */

/** What a push is about. Each maps to one switch on Me › Notifications. */
export type PushCategory = "announcements" | "schedule" | "messages" | "meetings";

/** `users/{uid}.notificationPrefs`. Absent keys mean on. */
export interface NotificationPrefs {
  announcements?: boolean;
  messages?: boolean;
  /** Schedule changes: a saved session moved room or time, or was cancelled. */
  sessionReminders?: boolean;
  /** Meeting requests (the meeting scheduler, B5 of T561, is not built yet). */
  meetings?: boolean;
}

/** The pref key each category is switched by. `schedule` keeps the older key name. */
export const PUSH_PREF_KEY: Record<PushCategory, keyof NotificationPrefs> = {
  announcements: "announcements",
  schedule: "sessionReminders",
  messages: "messages",
  meetings: "meetings",
};

/** The keys the rules accept in `notificationPrefs`. */
export const NOTIFICATION_PREF_KEYS: readonly (keyof NotificationPrefs)[] = [
  "announcements",
  "messages",
  "sessionReminders",
  "meetings",
];

/** Whether this person wants a push of this category. Only an explicit `false` says no. */
export function wantsPush(prefs: NotificationPrefs | null | undefined, category: PushCategory): boolean {
  return prefs?.[PUSH_PREF_KEY[category]] !== false;
}

export type PushPlatform = "ios" | "android";
export type PushService = "apns" | "fcm";
export type ApnsEnv = "sandbox" | "production";

/** `users/{uid}/pushTokens/{deviceId}`. Written by the app, owner-only. */
export interface DevicePushTokenDoc<T = unknown> {
  eventId: string;
  uid: string;
  deviceId: string;
  platform: PushPlatform;
  service: PushService;
  token: string;
  /**
   * Which APNs gateway issued the token, as the app believes it: a debug build
   * gets sandbox tokens, a TestFlight or App Store build production ones. The
   * server tries the other gateway once on `BadDeviceToken` and corrects this.
   */
  apnsEnv?: ApnsEnv;
  /**
   * The ActivityKit push token of the running "Today at KGC" Live Activity
   * (T528 phase 2), hex. Absent when none is running.
   */
  liveActivityToken?: string;
  /** e.g. "1.0.0 (12)", for support. */
  appVersion?: string;
  updatedAt: T;
}

/** `pushLog/{id}`: one document per send. Server-only, no rules match block. */
export interface PushLogDoc<T = unknown> {
  eventId: string;
  kind: "announcement" | "agenda-change" | "message" | "desk-message" | "live-activity";
  /** The announcement, session or thread the push is about. */
  refId: string;
  title: string;
  /** False when no APNs key is configured: nothing left the server. */
  configured: boolean;
  /** People in the audience before preferences. */
  users: number;
  /** People who switched this category off. */
  optedOut: number;
  devices: number;
  sent: number;
  failed: number;
  /** Tokens deleted because Apple or Google said the app is gone. */
  pruned: number;
  detail: string;
  createdAt: T;
}

/** The app-side install id: letters, digits, `-` and `_`, 8 to 64 long. */
export const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
/** An APNs device or Live Activity token: hex, 64 to 200 characters. */
export const APNS_TOKEN_PATTERN = /^[0-9a-f]{64,200}$/;
/** An FCM registration token: no whitespace, at most 4096 characters. */
export const FCM_TOKEN_PATTERN = /^[A-Za-z0-9_:\-.]{20,4096}$/;

export function isDeviceId(v: unknown): v is string {
  return typeof v === "string" && DEVICE_ID_PATTERN.test(v);
}

export function isPushToken(service: PushService, v: unknown): v is string {
  if (typeof v !== "string") return false;
  return service === "apns" ? APNS_TOKEN_PATTERN.test(v) : FCM_TOKEN_PATTERN.test(v);
}

/** What one push says and where tapping it goes. */
export interface PushMessage {
  category: PushCategory;
  title: string;
  body: string;
  /** In-app path, checked by `safeHref` on the phone. */
  href: string;
  /** Groups notifications on the Lock Screen (iOS `thread-id`). */
  group?: string;
  /** Replaces an earlier notification with the same id (APNs `apns-collapse-id`, max 64 bytes). */
  collapseId?: string;
}

export const PUSH_TITLE_MAX = 120;
export const PUSH_BODY_MAX = 600;

/** Shorten to `max` characters on a word boundary where one is near, with an ellipsis. */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * The APNs JSON body for an alert push. Our own keys go in a `body` object
 * beside `aps`, because that is where expo-notifications reads a remote
 * notification's `content.data` from on iOS (`NotificationRecords.swift`,
 * `userInfo["body"]`); anywhere else the app would see no link to open.
 */
export function apnsAlertPayload(msg: PushMessage): Record<string, unknown> {
  return {
    aps: {
      alert: { title: clip(msg.title, PUSH_TITLE_MAX), body: clip(msg.body, PUSH_BODY_MAX) },
      sound: "default",
      ...(msg.group ? { "thread-id": msg.group } : {}),
    },
    body: { href: msg.href, category: msg.category },
  };
}

/**
 * Where a tapped notification may take the app. Only paths inside the app,
 * on the screens a push links to; anything else opens nothing. The server
 * writes `href`, but a payload is still input and the router would happily
 * follow `//evil` or a `kgc://` link out of it.
 */
const SAFE_HREF = /^\/(agenda|messages|community|people|home|me)(\/[A-Za-z0-9_-]{1,128}){0,3}(\?[A-Za-z0-9_=&-]{1,200})?$/;

export function safeHref(v: unknown): string | null {
  return typeof v === "string" && SAFE_HREF.test(v) ? v : null;
}

/** The ids the dead-token decision needs, from an APNs or FCM reply. */
export type DeliveryVerdict = "sent" | "dead" | "wrong-env" | "retry" | "failed";

/**
 * Read an APNs reply. Only "the app is gone" deletes a token:
 * 410 (Unregistered, ExpiredToken), and `BadDeviceToken` once both gateways
 * have refused it. `BadDeviceToken` alone usually means a sandbox token sent
 * to production or the reverse, which is worth one retry on the other gateway,
 * not a deletion.
 */
export function apnsVerdict(status: number, reason?: string): DeliveryVerdict {
  if (status === 200) return "sent";
  if (status === 410) return "dead";
  if (status === 400 && reason === "BadDeviceToken") return "wrong-env";
  if (status === 400 && reason === "DeviceTokenNotForTopic") return "dead";
  if (status === 429 || status >= 500) return "retry";
  return "failed";
}

/** Read an FCM error code (firebase-admin `messaging/...`). */
export function fcmVerdict(code: string | undefined): DeliveryVerdict {
  if (!code) return "sent";
  if (
    code === "messaging/registration-token-not-registered" ||
    code === "messaging/invalid-registration-token"
  ) {
    return "dead";
  }
  if (code === "messaging/server-unavailable" || code === "messaging/internal-error") return "retry";
  return "failed";
}

/** The body of a direct-message push: who, and the start of what they wrote. */
export function messagePushBody(text: string): string {
  return clip(text, 180);
}
