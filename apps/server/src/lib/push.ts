import type { PushDevice } from '@scc/shared';
import { generateVAPIDKeys, sendNotification, WebPushError } from 'web-push';

export interface PushMessage {
  title: string;
  body: string;
  /** Where a tap leads, within this app. */
  url: string;
  /** A newer message with the same tag replaces the older one. */
  tag: string;
}
export interface PushKeys {
  publicKey: string;
  privateKey: string;
}
/** `gone` means the browser has withdrawn its permission, so the address is of no use any more. */
export type PushResult = 'sent' | 'gone' | 'failed';
export type PushSender = (device: PushDevice, message: PushMessage, keys: PushKeys, options: { urgent: boolean }) => Promise<PushResult>;

export const newPushKeys = (): PushKeys => generateVAPIDKeys();

/** Encrypted for one browser and signed with our own key, as the Web Push standard asks. */
export function pushSender(appUrl: string): PushSender {
  const subject = appUrl.replace(/^http:/, 'https:');
  return async (device, message, keys, { urgent }) => {
    try {
      await sendNotification(device, JSON.stringify(message), {
        vapidDetails: { subject, ...keys },
        // A reminder that arrives hours late is worse than none.
        TTL: urgent ? 3600 : 12 * 3600,
        urgency: urgent ? 'high' : 'normal',
        timeout: 10_000,
      });
      return 'sent';
    } catch (err) {
      return err instanceof WebPushError && [403, 404, 410].includes(err.statusCode) ? 'gone' : 'failed';
    }
  };
}
