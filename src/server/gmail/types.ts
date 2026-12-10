/** The subset of the Gmail API message resource we use. */
export interface GmailHeader {
  name: string;
  value: string;
}

export interface GmailMessagePart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { data?: string; size?: number; attachmentId?: string };
  parts?: GmailMessagePart[];
}

export interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  /** ms since epoch, as a string */
  internalDate?: string;
  payload?: GmailMessagePart;
}

export interface GmailHistoryPage {
  history?: {
    id: string;
    messagesAdded?: { message: { id: string; threadId: string; labelIds?: string[] } }[];
  }[];
  nextPageToken?: string;
  /** The mailbox's current historyId: the cursor to resume from next time. */
  historyId: string;
}

/** A message reduced to what the classifier needs. Lives in memory only, never persisted whole. */
export interface ParsedEmail {
  gmailMessageId: string;
  gmailThreadId: string;
  from: { name: string | null; address: string; domain: string };
  subject: string;
  receivedAt: Date;
  /** Plain-text body (HTML converted), quoted replies NOT yet stripped. */
  text: string;
  hasListUnsubscribe: boolean;
}
