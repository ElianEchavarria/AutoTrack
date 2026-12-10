/**
 * Gmail's push payload, as delivered by a Pub/Sub push subscription:
 *   { message: { data: base64(JSON { emailAddress, historyId }), messageId, ... }, subscription }
 * The notification carries no message ids or content, only "this mailbox changed, up to
 * historyId". The worker asks Gmail what changed.
 */
export interface GmailNotification {
  emailAddress: string;
  historyId: string;
  /** Pub/Sub's id for this delivery; redeliveries of the same message keep it. */
  pubsubMessageId: string | null;
}

export function parsePushBody(body: unknown): GmailNotification | null {
  if (!body || typeof body !== "object") return null;
  const message = (body as { message?: { data?: unknown; messageId?: unknown; message_id?: unknown } }).message;
  if (!message || typeof message.data !== "string") return null;

  let data: { emailAddress?: unknown; historyId?: unknown };
  try {
    data = JSON.parse(Buffer.from(message.data, "base64").toString("utf8"));
  } catch {
    return null;
  }
  const historyId = typeof data.historyId === "number" ? String(data.historyId) : data.historyId;
  if (typeof data.emailAddress !== "string" || typeof historyId !== "string" || !/^\d+$/.test(historyId)) return null;

  const id = message.messageId ?? message.message_id;
  return {
    emailAddress: data.emailAddress.trim().toLowerCase(),
    historyId,
    pubsubMessageId: typeof id === "string" ? id : null,
  };
}

/** Gmail history ids are uint64 decimal strings: compare as BigInt, never as numbers. */
export function historyIdGreater(a: string, b: string | null | undefined): boolean {
  if (!b) return true;
  return BigInt(a) > BigInt(b);
}
