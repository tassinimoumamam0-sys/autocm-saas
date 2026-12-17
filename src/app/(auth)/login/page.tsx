import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { AuthLayout } from "@/components/auth-layout";
import { countUsers, getCurrentUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Connexion" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const [user, total] = await Promise.all([getCurrentUser(), countUsers()]);
  if (total === 0) redirect("/setup");
  if (user) redirect("/");

  return (
    <AuthLayout
      title="Bon retour sur AutoCM"
      description="Connectez-vous pour piloter votre agent, suivre la file d'attente et publier sur votre chaîne YouTube."
    >
      <AuthForm mode="login" />
    </AuthLayout>
  );
}
