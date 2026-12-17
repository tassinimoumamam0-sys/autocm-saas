import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { SettingsForm } from "@/components/settings-form";
import { getAgentSettings } from "@/lib/agent";
import { requireUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Réglages de l'agent" };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await requireUser();
  const settings = await getAgentSettings(user.id);

  return (
    <>
      <PageHeader
        eyebrow="Agent"
        title="Réglages de l'agent"
        description="Définissez ce que votre chaîne publie, à quel rythme et avec quel niveau de contrôle. Tout est stocké dans Turso et appliqué par le planificateur."
      />
      <SettingsForm initial={settings} />
    </>
  );
}
