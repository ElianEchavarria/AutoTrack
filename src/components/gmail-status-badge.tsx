import { CircleAlert, Mail } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import type { GmailConnectionState } from "@/server/auth/google";

export const GMAIL_DISCONNECTED_COPY: Record<Extract<GmailConnectionState, { connected: false }>["reason"], string> = {
  NO_GOOGLE_ACCOUNT: "No Google account is linked.",
  SCOPE_NOT_GRANTED: "Gmail access was not granted on the Google consent screen.",
  NO_REFRESH_TOKEN: "Google did not issue offline access. Sign out and sign in again.",
};

export function GmailStatusBadge({ state }: { state: GmailConnectionState }) {
  if (state.connected) {
    return (
      <Badge variant="success">
        <Mail /> Gmail connected
      </Badge>
    );
  }
  return (
    <Link href="/settings" title={GMAIL_DISCONNECTED_COPY[state.reason]}>
      <Badge variant="warning">
        <CircleAlert /> Gmail not connected
      </Badge>
    </Link>
  );
}
