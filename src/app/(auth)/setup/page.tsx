import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { AuthLayout } from "@/components/auth-layout";
import { countUsers, getCurrentUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Configuration initiale" };
export const dynamic = "force-dynamic";

export default async function SetupPage() {
  const [user, total] = await Promise.all([getCurrentUser(), countUsers()]);
  if (user) redirect("/");
  if (total > 0) redirect("/login");

  return (
    <AuthLayout
      title="Bienvenue sur AutoCM"
      description="Créez le compte propriétaire de ce déploiement. Vous pourrez ensuite connecter votre chaîne YouTube et lancer votre premier agent."
    >
      <AuthForm mode="setup" />
    </AuthLayout>
  );
}
