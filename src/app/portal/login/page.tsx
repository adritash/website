import { redirect } from "next/navigation";
import Container from "@/components/ui/Container";
import { getCurrentUser } from "@/lib/portal/session";
import { portalConfigured } from "@/lib/portal/users";
import LoginForm from "./LoginForm";

export const metadata = { title: "Sign in" };

export default async function PortalLoginPage() {
  if (await getCurrentUser()) redirect("/portal");
  const configured = portalConfigured();
  return (
    <Container className="flex justify-center py-16 sm:py-24">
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
    </Container>
  );
}
