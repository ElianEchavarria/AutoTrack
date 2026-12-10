/** The user's Google grant is gone (revoked, expired, or never had offline access). Retrying won't help. */
export class GmailAuthError extends Error {
  constructor(message = "Gmail access was revoked or expired. Sign in again to reconnect.") {
    super(message);
    this.name = "GmailAuthError";
  }
}

export class GmailApiError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = "GmailApiError";
  }
}

/**
 * The Google Cloud project behind AUTH_GOOGLE_ID can't call the Gmail API (it isn't enabled).
 * Subclasses GmailAuthError so it is treated the same way: not retried, message shown in the UI.
 */
export class GmailApiDisabledError extends GmailAuthError {
  constructor() {
    super("The Gmail API isn't enabled for this app's Google Cloud project. Enable it, then use Re-scan in Settings.");
    this.name = "GmailApiDisabledError";
  }
}
