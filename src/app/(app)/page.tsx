import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton } from "@/components/action-button";
import { GenerateButton } from "@/components/generate-button";
import { Icon } from "@/components/icon";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { listRecentActivities } from "@/lib/activities";
import { getAgentSettings } from "@/lib/agent";
import { requireUser } from "@/lib/auth";
import { AGENT_MODES, VIDEO_FORMATS, type JobStatus } from "@/lib/constants";
import { checkEnvironment, getInvalidEnvNames } from "@/lib/env";
import {
  getDailyQuota,
  getUpcomingSlots,
  listPublishedBetween,
} from "@/lib/jobs";
import {
  formatDateTime,
  formatLongDate,
  getDayBoundsUtc,
} from "@/lib/time";
import { getYoutubeAccount } from "@/lib/youtube";

export const metadata: Metadata = { title: "Tableau de bord" };
export const dynamic = "force-dynamic";

const DOT_BY_LEVEL: Record<string, string> = {
  success: "timeline-dot timeline-dot-success",
  warning: "timeline-dot timeline-dot-warning",
  error: "timeline-dot timeline-dot-error",
  info: "timeline-dot",
};

export default async function DashboardPage() {
  const user = await requireUser();
  const settings = await getAgentSettings(user.id);
  const now = new Date();
  const bounds = getDayBoundsUtc(now, settings.timezone);
  const keys = checkEnvironment();

  const [account, quota, publishedToday, activities, upcoming] = await Promise.all([
    getYoutubeAccount(user.id),
    getDailyQuota(user.id, settings, now),
    listPublishedBetween(user.id, bounds.start, bounds.end),
    listRecentActivities(user.id, 8),
    getUpcomingSlots(user.id, settings, now, 1),
  ]);

  const invalidKeys = getInvalidEnvNames(keys);
  const keysOk = invalidKeys.length === 0;
  const needsReconnect = Boolean(account?.tokenError);

  let disabledReason: string | undefined;
  if (!settings.isActive) {
    disabledReason = "L'agent est en pause. Réactivez-le pour générer une vidéo.";
  } else if (!account) {
    disabledReason = "Connectez votre chaîne YouTube pour lancer une génération.";
  } else if (needsReconnect) {
    disabledReason = "Reconnectez votre chaîne YouTube : le jeton doit être renouvelé.";
  } else if (!keysOk) {
    disabledReason = `Configuration serveur incomplète : ${invalidKeys.join(", ")}.`;
  } else if (quota.remaining <= 0) {
    disabledReason = "Quota du jour atteint. Réessayez demain ou augmentez la fréquence dans les réglages.";
  }
  const canGenerate = disabledReason === undefined;

  const modeLabel = AGENT_MODES.find((mode) => mode.value === settings.mode)?.label ?? settings.mode;
  const formatLabel =
    VIDEO_FORMATS.find((format) => format.value === settings.format)?.label ?? settings.format;
  const quotaPercent = Math.min(100, Math.round((quota.used / Math.max(1, quota.limit)) * 100));
  const missingCount = invalidKeys.length;

  return (
    <>
      <PageHeader
        eyebrow={formatLongDate(now, settings.timezone)}
        title="Tableau de bord"
        description="Pilotez votre chaîne YouTube de bout en bout : script, voix off, montage et publication, entièrement dans le cloud."
        actions={<GenerateButton disabled={!canGenerate} disabledReason={disabledReason} />}
      />

      {!keysOk ? (
        <div className="animate-in mb-5 flex flex-col gap-2 rounded-2xl border border-line bg-warn-soft px-4 py-3.5 text-sm text-warn sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2.5 leading-relaxed">
            <Icon name="alert" size={18} className="mt-0.5 flex-none" />
            <span>
              Configuration serveur incomplète : {missingCount} variable{missingCount > 1 ? "s" : ""} à
              corriger. Consultez le détail dans « Clés et configuration » ci-dessous.
            </span>
          </p>
        </div>
      ) : null}

      <section className="animate-in grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-label="État de l'agent">
        {/* Agent */}
        <article className="card flex flex-col p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-accent-soft text-accent">
                <Icon name="sparkles" size={19} />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-ink">Agent de contenu</h2>
                <p className="mt-0.5 text-xs text-muted">Création et publication</p>
              </div>
            </div>
            {settings.isActive ? (
              <span className="badge badge-ok">
                <span className="badge-dot" aria-hidden="true" />
                Actif
              </span>
            ) : (
              <span className="badge badge-warn">
                <span className="badge-dot" aria-hidden="true" />
                En pause
              </span>
            )}
          </div>

          <dl className="mt-5 space-y-2.5 text-sm">
            <div className="flex items-start justify-between gap-3">
              <dt className="text-muted">Mode</dt>
              <dd className="text-right font-medium text-ink">{modeLabel}</dd>
            </div>
            <div className="flex items-start justify-between gap-3">
              <dt className="text-muted">Rythme</dt>
              <dd className="text-right font-medium text-ink">
                {settings.videosPerDay} vidéo{settings.videosPerDay > 1 ? "s" : ""} / jour
              </dd>
            </div>
            <div className="flex items-start justify-between gap-3">
              <dt className="text-muted">Prochain créneau</dt>
              <dd className="text-right font-medium text-ink">
                {upcoming[0]?.label ?? "Aucun créneau à venir"}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-3">
              <dt className="shrink-0 text-muted">Format</dt>
              <dd className="text-right font-medium text-ink">{formatLabel}</dd>
            </div>
          </dl>

          <p className="mt-4 line-clamp-2 text-xs leading-relaxed text-muted" title={settings.niche}>
            {settings.niche}
          </p>

          <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">
            <ActionButton
              endpoint="/api/agent/toggle"
              body={{ active: !settings.isActive }}
              label={settings.isActive ? "Mettre en pause" : "Réactiver l'agent"}
              pendingLabel={settings.isActive ? "Mise en pause…" : "Réactivation…"}
              icon={settings.isActive ? "pause" : "play"}
            />
            <Link href="/settings" className="btn btn-ghost btn-sm">
              <Icon name="settings" size={15} />
              <span>Réglages</span>
            </Link>
          </div>
        </article>

        {/* YouTube */}
        <article className="card flex flex-col p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-danger-soft text-danger">
                <Icon name="youtube" size={20} />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-ink">Chaîne YouTube</h2>
                <p className="mt-0.5 text-xs text-muted">Compte de publication</p>
              </div>
            </div>
            {!account ? (
              <span className="badge badge-neutral">
                <span className="badge-dot" aria-hidden="true" />
                Non connectée
              </span>
            ) : needsReconnect ? (
              <span className="badge badge-danger">
                <span className="badge-dot" aria-hidden="true" />
                À reconnecter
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
              <div className="mt-5 flex items-center gap-3">
                {account.channelThumbnail ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={account.channelThumbnail}
                    alt=""
                    width={44}
                    height={44}
                    className="h-11 w-11 flex-none rounded-full border border-line object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="inline-flex h-11 w-11 flex-none items-center justify-center rounded-full border border-line bg-panel-2 text-muted">
                    <Icon name="youtube" size={19} />
                  </span>
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-ink">
                    {account.channelTitle ?? "Chaîne YouTube"}
                  </p>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-muted">
                    {account.channelId ?? "Identifiant inconnu"}
                  </p>
                </div>
              </div>

              {needsReconnect ? (
                <p className="mt-4 rounded-xl bg-danger-soft px-3 py-2.5 text-xs leading-relaxed text-danger">
                  {account.tokenError ?? "Le jeton YouTube doit être renouvelé."}
                </p>
              ) : (
                <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-muted">
                  <Icon name="shield" size={15} className="mt-0.5 flex-none text-ok" />
                  <span>
                    Jetons chiffrés dans Turso et renouvelés automatiquement avant chaque envoi.
                  </span>
                </p>
              )}

              <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">
                <Link href="/accounts" className="btn btn-secondary btn-sm">
                  <Icon name={needsReconnect ? "refresh" : "settings"} size={15} />
                  <span>{needsReconnect ? "Reconnecter la chaîne" : "Gérer la connexion"}</span>
                </Link>
              </div>
            </>
          ) : (
            <>
              <p className="mt-5 text-sm leading-relaxed text-muted">
                Aucune chaîne n&apos;est connectée. Autorisez AutoCM avec Google OAuth pour permettre
                l&apos;envoi des vidéos.
              </p>
              <div className="mt-auto pt-5">
                <Link href="/accounts" className="btn btn-primary btn-sm">
                  <Icon name="youtube" size={15} />
                  <span>Connecter ma chaîne</span>
                </Link>
              </div>
            </>
          )}
        </article>

        {/* Quota */}
        <article className="card flex flex-col p-5 sm:p-6 md:col-span-2 xl:col-span-1">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-info-soft text-info">
                <Icon name="clock" size={19} />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-ink">Quota du jour</h2>
                <p className="mt-0.5 text-xs text-muted">{bounds.localDate}</p>
              </div>
            </div>
            {quota.remaining === 0 ? (
              <span className="badge badge-warn">
                <span className="badge-dot" aria-hidden="true" />
                Atteint
              </span>
            ) : (
              <span className="badge badge-accent">
                <span className="badge-dot" aria-hidden="true" />
                {quota.remaining} restante{quota.remaining > 1 ? "s" : ""}
              </span>
            )}
          </div>

          <div className="mt-6 flex items-end gap-2">
            <span className="text-4xl font-semibold leading-none tracking-tight text-ink tabular-nums">
              {quota.used}
            </span>
            <span className="pb-0.5 text-sm text-muted">/ {quota.limit} vidéos générées</span>
          </div>

          <div
            className="mt-4 h-2 w-full overflow-hidden rounded-full bg-panel-2"
            role="progressbar"
            aria-label="Quota quotidien utilisé"
            aria-valuemin={0}
            aria-valuemax={quota.limit}
            aria-valuenow={Math.min(quota.used, quota.limit)}
          >
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-500"
              style={{ width: `${quotaPercent}%` }}
            />
          </div>

          <p className="mt-3 text-xs leading-relaxed text-muted">
            Réinitialisation à minuit ({settings.timezone}). Chaque génération, manuelle ou planifiée,
            consomme une unité.
          </p>

          <div className="mt-auto pt-5">
            <Link href="/queue" className="btn btn-ghost btn-sm -ml-2">
              <Icon name="queue" size={15} />
              <span>Voir la file d&apos;attente</span>
              <Icon name="chevronRight" size={14} />
            </Link>
          </div>
        </article>
      </section>

      {/* Configuration */}
      <section className="card animate-in mt-5 p-5 sm:p-6" aria-labelledby="config-title">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-panel-2 text-muted">
              <Icon name="key" size={19} />
            </span>
            <div>
              <h2 id="config-title" className="text-base font-semibold text-ink">
                Clés et configuration serveur
              </h2>
              <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
                Vérification effectuée côté serveur. Seuls le nom et l&apos;état de chaque variable
                sont affichés : aucune valeur secrète n&apos;est envoyée au navigateur.
              </p>
            </div>
          </div>
          <span className={`badge ${keysOk ? "badge-ok" : "badge-warn"} shrink-0`}>
            <span className="badge-dot" aria-hidden="true" />
            {keysOk ? "Tout est prêt" : `${missingCount} à corriger`}
          </span>
        </div>

        <div className="mt-5 grid gap-x-6 gap-y-4 border-t border-line pt-5 sm:grid-cols-2 xl:grid-cols-3">
          {keys.map((check) => (
            <div key={check.name} className="flex items-start gap-3">
              <span className={`key-dot key-dot-${check.status} mt-1.5`} aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-medium leading-snug text-ink">
                  {check.label}{" "}
                  <span className="font-mono text-[10px] font-normal tracking-tight text-muted">
                    {check.name}
                  </span>
                </p>
                <p
                  className={`mt-0.5 text-xs leading-relaxed ${
                    check.status === "ok"
                      ? "text-muted"
                      : check.status === "missing"
                        ? "text-warn"
                        : "text-danger"
                  }`}
                >
                  {check.detail}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Publications + activité */}
      <section className="mt-5 grid gap-5 xl:grid-cols-[1.05fr_0.95fr]">
        <article className="card animate-in p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-ink">Publications du jour</h2>
              <p className="mt-0.5 text-xs text-muted">Vidéos réellement publiées sur YouTube aujourd&apos;hui.</p>
            </div>
            <span className={`badge ${publishedToday.length > 0 ? "badge-ok" : "badge-neutral"}`}>
              {publishedToday.length} publiée{publishedToday.length > 1 ? "s" : ""}
            </span>
          </div>

          {publishedToday.length === 0 ? (
            <div className="mt-5 flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-panel-2 px-4 py-10 text-center">
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-panel text-muted">
                <Icon name="youtube" size={20} />
              </span>
              <p className="mt-3 text-sm font-medium text-ink">Aucune publication aujourd&apos;hui</p>
              <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted">
                Les vidéos publiées apparaîtront ici avec leur heure et leur lien YouTube.
              </p>
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-line">
              {publishedToday.map((job) => (
                <li key={job.id} className="flex items-start justify-between gap-4 py-3.5 first:pt-1 last:pb-0">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={job.status as JobStatus} />
                      <span className="text-[11px] text-muted">
                        {formatDateTime(job.publishedAt ?? job.updatedAt, settings.timezone, {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                    <p className="mt-2 text-sm font-medium leading-snug text-ink">{job.title}</p>
                  </div>
                  {job.youtubeUrl ? (
                    <a
                      href={job.youtubeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-secondary btn-sm shrink-0"
                    >
                      <Icon name="external" size={14} />
                      <span>Voir</span>
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </article>

        <article className="card animate-in p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-ink">Activité récente</h2>
              <p className="mt-0.5 text-xs text-muted">Les derniers événements de votre agent.</p>
            </div>
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-panel-2 text-muted">
              <Icon name="clock" size={17} />
            </span>
          </div>

          {activities.length === 0 ? (
            <div className="mt-5 rounded-2xl border border-dashed border-line bg-panel-2 px-4 py-10 text-center">
              <p className="text-sm font-medium text-ink">Aucune activité pour le moment</p>
              <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-muted">
                Connectez YouTube puis lancez « Générer maintenant » pour voir apparaître les étapes
                de création et de publication.
              </p>
            </div>
          ) : (
            <ul className="mt-4 space-y-4">
              {activities.map((activity) => (
                <li key={activity.id} className="flex items-start gap-3">
                  <span className={DOT_BY_LEVEL[activity.level] ?? "timeline-dot"} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm leading-relaxed text-ink">{activity.message}</p>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {formatDateTime(activity.createdAt, settings.timezone)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </article>
      </section>
    </>
  );
}
