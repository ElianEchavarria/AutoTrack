import { CheckCircle2, EyeOff, Lock, Trash2 } from "lucide-react";
import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";
import { Button } from "@/components/ui/button";

const PRIVACY_POINTS = [
  { icon: EyeOff, text: "Read-only Gmail access. AutoTrack can never send, delete, or change your email." },
  { icon: Lock, text: "Email bodies are never stored, only the fields we extract. OAuth tokens are encrypted at rest." },
  { icon: Trash2, text: "One button disconnects Gmail and permanently deletes everything." },
];

export default async function LandingPage({ searchParams }: PageProps<"/">) {
  const session = await auth();
  if (session?.user) redirect("/board");

  const params = await searchParams;
  const deleted = params.deleted === "1";
  const authError = typeof params.error === "string";

  async function signInWithGoogle() {
    "use server";
    await signIn("google", { redirectTo: "/board" });
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-10 px-6 py-16">
      <div className="space-y-4">
        <p className="text-sm font-medium tracking-wide text-muted-foreground uppercase">AutoTrack</p>
        <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
          Your internship pipeline, updated from your inbox.
        </h1>
        <p className="text-lg text-muted-foreground text-pretty">
          Connect Gmail once. AutoTrack spots application confirmations, OA invites, interviews, offers, and
          rejections, and keeps your board current without any manual entry.
        </p>
      </div>

      {deleted && (
        <p role="status" className="flex items-center gap-2 rounded-md border bg-card px-4 py-3 text-sm">
          <CheckCircle2 className="size-4 text-emerald-600" />
          Your account and all associated data were deleted.
        </p>
      )}
      {authError && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-card px-4 py-3 text-sm text-destructive">
          Sign-in didn&apos;t complete. Please try again.
        </p>
      )}

      <form action={signInWithGoogle}>
        <Button size="lg" type="submit">
          Continue with Google
        </Button>
      </form>

      <ul className="space-y-3 border-t pt-8">
        {PRIVACY_POINTS.map(({ icon: Icon, text }) => (
          <li key={text} className="flex gap-3 text-sm text-muted-foreground">
            <Icon className="mt-0.5 size-4 shrink-0" />
            {text}
          </li>
        ))}
      </ul>
    </main>
  );
}
