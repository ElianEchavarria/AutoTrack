import { defaultPushDeps, handlePush } from "@/server/pubsub/handle-push";

/**
 * Gmail push notifications, delivered by a Cloud Pub/Sub push subscription.
 * Authenticated by the subscription's OIDC token, not by a session: see handle-push.ts.
 */
export async function POST(request: Request): Promise<Response> {
  const deps = defaultPushDeps();
  if (!deps) return new Response("Push notifications are not configured.", { status: 404 });
  return handlePush(request, deps);
}
