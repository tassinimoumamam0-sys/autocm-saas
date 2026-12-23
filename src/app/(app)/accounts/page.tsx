import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton } from "@/components/action-button";
import { CopyField } from "@/components/copy-field";
import { Icon } from "@/components/icon";
import { PageHeader } from "@/components/page-header";
import { getAgentSettings } from "@/lib/agent";
import { requireUser } from "@/lib/auth";
import { checkEnvironment, getYoutubeRedirectUri } from "@/lib/env";
import { formatDateTime } from "@/lib/time";
import { getYoutubeAccount, YOUTUBE_SCOPES } from "@/lib/youtube";

export const metadata: Metadata = { title: "Mes comptes" };
export const dynamic = "force-dynamic";

const CALLBACK_REASONS: Record<string, string> = {
  config:
    "La configuration Google OAuth est incomplète. Ajoutez GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET sur Vercel, puis redéployez.",
  denied: "Vous avez refusé l'autorisation Google. Aucune donnée n'a été enregistrée.",
  state: "La demande OAuth a expiré ou n'est plus valide. Relancez la connexion.",
  token:
    "Google a refusé l'échange du jeton. Vérifiez l'URI de redirection exacte et les identifiants OAuth.",
  channel:
    "Aucune chaîne YouTube n'a été trouvée pour ce compte Google. Choisissez une chaîne lors de l'autorisation.",
  oauth: "L'autorisation Google n'a pas abouti. Réessayez.",
  unknown: "La connexion YouTube a échoué. Consultez l'activité récente pour plus de détails.",
};

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ youtube?: string | string[]; reason?: string | string[] }>;
}) {
  const user = await requireUser();
  const params = await searchParams;
  const youtubeParam = Array.isArray(params.youtube) ? params.youtube[0] : params.youtube;
  const reasonParam = Array.isArray(params.reason) ? params.reason[0] : params.reason;

  const [settings, account, checks] = await Promise.all([
    getAgentSettings(user.id),
    getYoutubeAccount(user.id),
    Promise.resolve(checkEnvironment()),
  ]);

  const redirectUri = getYoutubeRedirectUri();
  const missingGoogle = checks
    .filter((check) =>
      ["NEXT_PUBLIC_APP_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"].includes(check.name),
    )
    .filter((check) => check.status !== "ok")
    .map((check) => check.name);

  return (
    <>
      <PageHeader
        eyebrow="Comptes"
        title="Mes comptes"
        description="Connectez la chaîne YouTube de votre choix avec Google OAuth 2.0. AutoCM chiffre les jetons dans Turso et les renouvelle automatiquement avant chaque envoi."
      />

      {youtubeParam === "connected" ? (
        <div
          role="status"
          className="animate-in mb-5 flex items-start gap-2.5 rounded-2xl border border-transparent bg-ok-soft px-4 py-3.5 text-sm leading-relaxed text-ok"
        >
          <Icon name="check" size={18} className="mt-0.5 flex-none" />
          <p>
            Chaîne YouTube connectée. Vous pouvez lancer une génération depuis le tableau de bord ou
            laisser le planificateur travailler aux prochains créneaux.
          </p>
        </div>
      ) : null}

      {youtubeParam === "error" ? (
        <div
          role="alert"
          className="animate-in mb-5 flex items-start gap-2.5 rounded-2xl border border-transparent bg-danger-soft px-4 py-3.5 text-sm leading-relaxed text-danger"
        >
          <Icon name="alert" size={18} className="mt-0.5 flex-none" />
          <p>{CALLBACK_REASONS[reasonParam ?? "unknown"] ?? CALLBACK_REASONS.unknown}</p>
        </div>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[1.15fr_0.85fr]">
        {/* Chaîne YouTube */}
        <section className="card animate-in p-5 sm:p-6" aria-labelledby="youtube-account-title">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-danger-soft text-danger">
                <Icon name="youtube" size={20} />
              </span>
              <div>
                <h2 id="youtube-account-title" className="text-base font-semibold text-ink">
                  Chaîne YouTube
                </h2>
                <p className="mt-0.5 text-xs text-muted">Google OAuth 2.0 · YouTube Data API v3</p>
              </div>
            </div>
            {!account ? (
              <span className="badge badge-neutral">
                <span className="badge-dot" aria-hidden="true" />
                Non connectée
              </span>
            ) : account.tokenError ? (
              <span className="badge badge-danger">
                <span className="badge-dot" aria-hidden="true" />
                Reconnexion requise
              </span>
            ) : (
              <span className="badge badge-ok">
                <span className="badge-dot" aria-hidden="true" />
                Connectée
              </span>
            )}
          </div>

          {account ? (
            <>
              <div className="mt-6 flex flex-col gap-4 rounded-2xl border border-line bg-panel-2 p-4 sm:flex-row sm:items-center">
                {account.channelThumbnail ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={account.channelThumbnail}
                    alt=""
                    width={56}
                    height={56}
                    className="h-14 w-14 flex-none rounded-full border border-line object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="inline-flex h-14 w-14 flex-none items-center justify-center rounded-full border border-line bg-panel text-muted">
                    <Icon name="youtube" size={22} />
                  </span>
                )}
                <div className="min-w-0">
                  <p className="truncate text-base font-semibold text-ink">
                    {account.channelTitle ?? "Chaîne YouTube"}
                  </p>
                  <p className="mt-1 break-all font-mono text-[11px] text-muted">
                    {account.channelId ?? "Identifiant indisponible"}
                  </p>
                </div>
              </div>

              {account.tokenError ? (
                <div className="mt-4 rounded-xl border border-transparent bg-danger-soft p-4">
                  <p className="flex items-center gap-2 text-xs font-semibold text-danger">
                    <Icon name="alert" size={15} />
                    <span>Le jeton YouTube doit être renouvelé</span>
                  </p>
                  <p className="mt-2 break-words text-xs leading-relaxed text-danger">
                    {account.tokenError}
                  </p>
                </div>
              ) : null}

              <dl className="mt-5 space-y-3 text-sm">
                <div className="flex items-start justify-between gap-4">
                  <dt className="text-muted">Connexion</dt>
                  <dd className="text-right font-medium text-ink">
                    {formatDateTime(account.connectedAt, settings.timezone, {
                      day: "2-digit",
                      month: "long",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </dd>
                </div>
                <div className="flex items-start justify-between gap-4">
                  <dt className="text-muted">Jeton d&apos;accès</dt>
                  <dd className="text-right font-medium text-ink">
                    Expire le{" "}
                    {formatDateTime(account.tokenExpiresAt, settings.timezone, {
                      day: "2-digit",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </dd>
                </div>
                <div className="flex items-start justify-between gap-4">
                  <dt className="text-muted">Jeton de rafraîchissement</dt>
                  <dd className="text-right font-medium text-ink">
                    {account.hasRefreshToken ? "Présent (chiffré)" : "Absent"}
                  </dd>
                </div>
                <div className="flex items-start justify-between gap-4">
                  <dt className="text-muted">Stockage</dt>
                  <dd className="text-right font-medium text-ink">Turso · AES-256-GCM</dd>
                </div>
              </dl>

              <div className="mt-6 flex flex-wrap items-start gap-2 border-t border-line pt-5">
                <a href="/api/auth/social/youtube" className="btn btn-primary btn-sm">
                  <Icon name="refresh" size={15} />
                  <span>{account.tokenError ? "Reconnecter la chaîne" : "Reconnecter"}</span>
                </a>
                <ActionButton
                  endpoint="/api/auth/social/youtube"
                  method="DELETE"
                  label="Déconnecter"
                  pendingLabel="Déconnexion…"
                  icon="trash"
                  className="btn btn-danger btn-sm"
                  confirmMessage="Déconnecter cette chaîne YouTube ? Les jetons chiffrés seront supprimés de Turso. Les vidéos déjà publiées ne sont pas affectées."
                />
              </div>
              <p className="hint mt-3">
                La reconnexion est utile si vous avez révoqué l&apos;accès, changé de chaîne ou si le
                jeton de rafraîchissement a expiré.
              </p>
            </>
          ) : (
            <>
              <p className="mt-5 text-sm leading-relaxed text-muted">
                Aucune chaîne YouTube n&apos;est connectée. Vous allez être redirigé vers Google pour
                autoriser AutoCM à déposer des vidéos et à lire les informations de votre chaîne.
              </p>

              {missingGoogle.length > 0 ? (
                <div className="mt-4 rounded-xl border border-transparent bg-warn-soft p-4 text-xs leading-relaxed text-warn">
                  <p className="flex items-start gap-2 font-semibold">
                    <Icon name="alert" size={15} className="mt-0.5 flex-none" />
                    <span>Configuration OAuth incomplète</span>
                  </p>
                  <p className="mt-2">
                    Renseignez d&apos;abord ces variables sur Vercel puis redéployez :{" "}
                    <span className="font-mono">{missingGoogle.join(", ")}</span>.
                  </p>
                </div>
              ) : null}

              <div className="mt-5 space-y-3">
                {[
                  "Autoriser la lecture des informations de la chaîne.",
                  "Autoriser l'envoi de vidéos sur YouTube.",
                  "Enregistrer les jetons chiffrés dans Turso.",
                ].map((line, index) => (
                  <div key={line} className="flex items-start gap-3 text-sm text-ink">
                    <span className="inline-flex h-6 w-6 flex-none items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">
                      {index + 1}
                    </span>
                    <span className="pt-0.5 leading-relaxed">{line}</span>
                  </div>
                ))}
              </div>

              <div className="mt-6 border-t border-line pt-5">
                <a href="/api/auth/social/youtube" className="btn btn-primary btn-lg">
                  <Icon name="youtube" size={18} />
                  <span>Connecter ma chaîne YouTube</span>
                </a>
              </div>
            </>
          )}
        </section>

        {/* Colonne latérale */}
        <div className="space-y-5">
          <section className="card animate-in p-5 sm:p-6" aria-labelledby="oauth-uri-title">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-accent-soft text-accent">
                <Icon name="link" size={19} />
              </span>
              <div>
                <h2 id="oauth-uri-title" className="text-base font-semibold text-ink">
                  URI de redirection OAuth
                </h2>
                <p className="mt-0.5 text-xs text-muted">À déclarer telle quelle dans Google Cloud Console.</p>
              </div>
            </div>

            <div className="mt-4">
              <CopyField label="URI de redirection autorisée" value={redirectUri} />
            </div>

            <ol className="mt-5 space-y-2.5 text-xs leading-relaxed text-muted">
              <li className="flex gap-2">
                <span className="font-semibold text-ink">1.</span>
                <span>
                  Activez <strong className="font-medium text-ink">YouTube Data API v3</strong> dans
                  « APIs &amp; Services » &gt; « Bibliothèque ».
                </span>
              </li>
              <li className="flex gap-2">
                <span className="font-semibold text-ink">2.</span>
                <span>
                  Créez un <strong className="font-medium text-ink">ID client OAuth de type Application Web</strong>{" "}
                  et collez l&apos;URI ci-dessus dans « URI de redirection autorisés ».
                </span>
              </li>
              <li className="flex gap-2">
                <span className="font-semibold text-ink">3.</span>
                <span>
                  Ajoutez les deux variables <code className="font-mono text-[11px]">GOOGLE_CLIENT_ID</code>{" "}
                  et <code className="font-mono text-[11px]">GOOGLE_CLIENT_SECRET</code> sur Vercel, puis
                  redéployez.
                </span>
              </li>
              <li className="flex gap-2">
                <span className="font-semibold text-ink">4.</span>
                <span>
                  Si l&apos;application OAuth est en mode « Test », ajoutez votre adresse Gmail dans les
                  utilisateurs test.
                </span>
              </li>
            </ol>

            <p className="hint mt-4">
              L&apos;URI dépend de <code className="font-mono text-[11px]">NEXT_PUBLIC_APP_URL</code>.
              Utilisez exactement le même domaine que celui configuré sur Vercel.
            </p>
          </section>

          <section className="card animate-in p-5 sm:p-6" aria-labelledby="scopes-title">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-panel-2 text-muted">
                <Icon name="shield" size={19} />
              </span>
              <div>
                <h2 id="scopes-title" className="text-base font-semibold text-ink">
                  Autorisations demandées
                </h2>
                <p className="mt-0.5 text-xs text-muted">Le strict nécessaire pour publier.</p>
              </div>
            </div>
            <ul className="mt-4 space-y-2.5">
              {YOUTUBE_SCOPES.map((scope) => (
                <li key={scope} className="code-pill">
                  {scope}
                </li>
              ))}
            </ul>
            <p className="hint mt-4">
              Les jetons d&apos;accès et de rafraîchissement sont chiffrés avec AES-256-GCM avant
              d&apos;être écrits dans Turso. Seul le serveur peut les déchiffrer.
            </p>
          </section>

          <section className="card animate-in p-5 sm:p-6">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-panel-2 text-muted">
                <Icon name="mail" size={19} />
              </span>
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-ink">Compte AutoCM</h2>
                <p className="mt-0.5 truncate text-xs text-muted">{user.email}</p>
              </div>
            </div>
            <p className="hint mt-4">
              Ce déploiement dispose d&apos;un compte propriétaire unique. Pour changer de chaîne
              YouTube, déconnectez la chaîne actuelle puis reconnectez celle de votre choix.
            </p>
            <Link href="/settings" className="btn btn-ghost btn-sm mt-3 -ml-2">
              <Icon name="settings" size={15} />
              <span>Réglages de l&apos;agent</span>
            </Link>
          </section>
        </div>
      </div>
    </>
  );
}
