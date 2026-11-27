import { redirect } from "next/navigation";
import { getContext } from "@/portal/lib/session";
import { portalConfigured } from "@/portal/lib/config";
import LoginForm from "./LoginForm";

export const metadata = { title: "Sign in" };

export default async function PortalLoginPage() {
  if (await getContext()) redirect("/portal");
  const configured = portalConfigured();
  return (
    <div className="mx-auto flex w-full max-w-7xl justify-center px-4 py-16 sm:py-24">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-surface-elevated p-7 shadow-sm">
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-gold-ink">Private</p>
        <h1 className="mt-2 text-2xl text-foreground">Sign in to the portal</h1>
        <p className="mt-2 text-sm text-muted">For invited accounts only.</p>
        {configured ? (
          <LoginForm />
        ) : (
          <p role="alert" className="mt-6 rounded-lg border border-border bg-surface p-3 text-sm text-muted">
            Sign-in is not set up on this site yet.
          </p>
        )}
      </div>
    </div>
  );
}
