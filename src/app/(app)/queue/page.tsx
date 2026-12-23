import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/icon";
import { JobCard } from "@/components/job-card";
import { PageHeader } from "@/components/page-header";
import { getAgentSettings } from "@/lib/agent";
import { requireUser } from "@/lib/auth";
import { JOB_STATUSES, JOB_STATUS_LABELS, type JobStatus } from "@/lib/constants";
import {
  getJobStatusCounts,
  getUpcomingSlots,
  listJobs,
} from "@/lib/jobs";
import { formatDateTime } from "@/lib/time";

export const metadata: Metadata = { title: "Calendrier & file d'attente" };
export const dynamic = "force-dynamic";

const FILTER_STATUSES = JOB_STATUSES.filter((status) => status !== "scheduled");

export default async function QueuePage({
  searchParams,
}: {
  searchParams: Promise<{ statut?: string | string[] }>;
}) {
  const user = await requireUser();
  const params = await searchParams;
  const rawStatus = Array.isArray(params.statut) ? params.statut[0] : params.statut;
  const activeFilter =
    rawStatus && (FILTER_STATUSES as readonly string[]).includes(rawStatus)
      ? (rawStatus as JobStatus)
      : undefined;

  const settings = await getAgentSettings(user.id);
  const now = new Date();
  const [counts, jobs, upcoming] = await Promise.all([
    getJobStatusCounts(user.id),
    listJobs(user.id, { status: activeFilter, limit: 100 }),
    getUpcomingSlots(user.id, settings, now, 8),
  ]);

  const totalJobs = Object.values(counts).reduce((sum, count) => sum + count, 0);

  return (
    <>
      <PageHeader
        eyebrow="Calendrier"
        title="Calendrier & file d'attente"
        description="Suivez chaque vidéo, des créneaux planifiés jusqu'à la publication. En cas d'échec, le message exact du moteur de rendu est affiché."
        actions={
          <Link href="/settings" className="btn btn-secondary btn-sm">
            <Icon name="settings" size={15} />
            <span>Modifier la planification</span>
          </Link>
        }
      />

      {!settings.isActive ? (
        <div className="animate-in mb-5 flex items-start gap-2.5 rounded-2xl border border-line bg-warn-soft px-4 py-3.5 text-sm leading-relaxed text-warn">
          <Icon name="pause" size={17} className="mt-0.5 flex-none" />
          <p>
            L&apos;agent est en pause : les créneaux planifiés ci-dessous ne seront pas traités et le
            planificateur ne créera aucune nouvelle tâche. Vous pouvez réactiver l&apos;agent depuis le
            tableau de bord.
          </p>
        </div>
      ) : null}

      {/* Filtres */}
      <div className="animate-in mb-5 flex flex-wrap items-center gap-2" role="navigation" aria-label="Filtrer les tâches par statut">
        <Link
          href="/queue"
          aria-current={activeFilter === undefined ? "page" : undefined}
          className={`badge px-3 py-1.5 text-xs transition-colors ${
            activeFilter === undefined ? "badge-accent" : "badge-neutral hover:text-ink"
          }`}
        >
          Toutes
          <span className="ml-0.5 tabular-nums opacity-70">{totalJobs}</span>
        </Link>
        {FILTER_STATUSES.map((status) => (
          <Link
            key={status}
            href={`/queue?statut=${status}`}
            aria-current={activeFilter === status ? "page" : undefined}
            className={`badge px-3 py-1.5 text-xs transition-colors ${
              activeFilter === status ? "badge-accent" : "badge-neutral hover:text-ink"
            }`}
          >
            {JOB_STATUS_LABELS[status]}
            <span className="ml-0.5 tabular-nums opacity-70">{counts[status]}</span>
          </Link>
        ))}
      </div>

      {activeFilter === undefined ? (
        <section className="animate-in mb-7" aria-labelledby="upcoming-title">
          <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
            <h2 id="upcoming-title" className="flex items-center gap-2 text-base font-semibold text-ink">
              <Icon name="calendar" size={18} className="text-accent" />
              Créneaux planifiés
            </h2>
            <p className="text-xs text-muted">
              {settings.videosPerDay} vidéo{settings.videosPerDay > 1 ? "s" : ""} par jour · fuseau{" "}
              {settings.timezone}
            </p>
          </div>

          {upcoming.length === 0 ? (
            <div className="card flex items-start gap-3 p-5 text-sm leading-relaxed text-muted">
              <Icon name="info" size={18} className="mt-0.5 flex-none text-muted" />
              <p>
                Aucun créneau à venir. Vérifiez la fréquence et les horaires dans les{" "}
                <Link href="/settings" className="font-medium text-accent underline-offset-2 hover:underline">
                  réglages de l&apos;agent
                </Link>
                .
              </p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {upcoming.map((slot) => (
                <article key={slot.scheduleKey} className="card-soft flex flex-col p-4">
                  <span className="badge badge-info w-fit">
                    <span className="badge-dot" aria-hidden="true" />
                    Planifiée
                  </span>
                  <p className="mt-3 text-sm font-semibold text-ink">{slot.label}</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    Script et visuels générés par Gemini au déclenchement du créneau.
                  </p>
                  <p className="mt-3 border-t border-line pt-3 text-[11px] text-muted">
                    {formatDateTime(slot.scheduledFor, settings.timezone, {
                      weekday: "short",
                      day: "2-digit",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}{" "}
                    · {settings.timezone}
                  </p>
                </article>
              ))}
            </div>
          )}
        </section>
      ) : null}

      <section aria-labelledby="jobs-title">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 id="jobs-title" className="text-base font-semibold text-ink">
            {activeFilter ? `Tâches · ${JOB_STATUS_LABELS[activeFilter]}` : "Toutes les tâches"}
          </h2>
          <p className="text-xs text-muted">
            {jobs.length} tâche{jobs.length > 1 ? "s" : ""}
            {totalJobs > jobs.length && !activeFilter ? " affichées (100 plus récentes)" : ""}
          </p>
        </div>

        {jobs.length === 0 ? (
          <div className="card flex flex-col items-center justify-center px-4 py-14 text-center">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-panel-2 text-muted">
              <Icon name="queue" size={22} />
            </span>
            <p className="mt-4 text-sm font-semibold text-ink">
              {activeFilter ? "Aucune tâche avec ce statut" : "Aucune tâche pour le moment"}
            </p>
            <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted">
              {activeFilter
                ? "Choisissez un autre filtre ou revenez à toutes les tâches."
                : "Lancez une première génération depuis le tableau de bord ou attendez le prochain créneau planifié."}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {activeFilter ? (
                <Link href="/queue" className="btn btn-secondary btn-sm">
                  Voir toutes les tâches
                </Link>
              ) : (
                <Link href="/" className="btn btn-primary btn-sm">
                  <Icon name="arrowRight" size={15} />
                  <span>Aller au tableau de bord</span>
                </Link>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {jobs.map((job) => (
              <JobCard key={job.id} job={job} timezone={settings.timezone} />
            ))}
          </div>
        )}
      </section>
    </>
  );
}
