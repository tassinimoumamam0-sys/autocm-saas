import { ActionButton } from "./action-button";
import { Icon } from "./icon";
import { StatusBadge } from "./status-badge";
import type { Job } from "@/lib/types";
import { formatDateTime } from "@/lib/time";

function formatShort(format: Job["format"]): string {
  return format === "vertical" ? "Vertical · Shorts" : "Horizontal · 16:9";
}

function formatMode(mode: Job["mode"]): string {
  return mode === "auto" ? "Publication automatique" : "Validation avant publication";
}

export function JobCard({ job, timezone }: { job: Job; timezone: string }) {
  const isScheduled = Boolean(job.scheduleKey);
  const referenceDate = job.scheduledFor ?? job.createdAt;
  const dateLabel = formatDateTime(referenceDate, timezone, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <article className="card animate-in p-5 sm:p-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={job.status} />
            <span className="badge badge-neutral">
              <Icon name={isScheduled ? "calendar" : "sparkles"} size={12} />
              {isScheduled ? `Créneau ${dateLabel}` : "Génération manuelle"}
            </span>
            <span className="badge badge-neutral">{formatShort(job.format)}</span>
            <span className="badge badge-neutral">{formatMode(job.mode)}</span>
          </div>
          <h3 className="mt-3 text-balance text-base font-semibold leading-snug text-ink">
            {job.title}
          </h3>
          <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
            <span>Créée le {formatDateTime(job.createdAt, timezone)}</span>
            {job.publishedAt ? (
              <span>
                Publiée le{" "}
                {formatDateTime(job.publishedAt, timezone, {
                  day: "2-digit",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            ) : null}
            <span>{job.language === "en" ? "English" : "Français"}</span>
          </p>
        </div>

        <div className="flex flex-none flex-wrap items-start gap-2 lg:max-w-[290px] lg:justify-end">
          {job.status === "awaiting_approval" ? (
            <>
              <ActionButton
                endpoint={`/api/jobs/${job.id}/approve`}
                label="Approuver et publier"
                pendingLabel="Approbation…"
                icon="check"
                className="btn btn-primary btn-sm"
              />
              <ActionButton
                endpoint={`/api/jobs/${job.id}/reject`}
                label="Rejeter"
                pendingLabel="Rejet…"
                icon="trash"
                className="btn btn-danger btn-sm"
                confirmMessage="Rejeter cette vidéo ? Elle ne sera pas publiée sur YouTube."
              />
            </>
          ) : null}

          {job.status === "failed" ? (
            <ActionButton
              endpoint={`/api/jobs/${job.id}/retry`}
              label="Relancer le rendu"
              pendingLabel="Relance…"
              icon="refresh"
              className="btn btn-secondary btn-sm"
              title="Relance le rendu avec les mêmes métadonnées, sans consommer de quota."
            />
          ) : null}

          {job.status === "published" && job.youtubeUrl ? (
            <a
              href={job.youtubeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary btn-sm"
            >
              <Icon name="external" size={14} />
              <span>Voir sur YouTube</span>
            </a>
          ) : null}

          {job.status === "queued" ||
          job.status === "generating" ||
          job.status === "uploading" ? (
            <span className="inline-flex items-center gap-2 rounded-xl bg-info-soft px-3 py-2 text-xs leading-relaxed text-info">
              <Icon name="loader" size={14} className="animate-spin" />
              <span>Traitement dans GitHub Actions…</span>
            </span>
          ) : null}
        </div>
      </div>

      {job.errorMessage ? (
        <div className="mt-4 rounded-xl border border-transparent bg-danger-soft p-4">
          <p className="flex items-center gap-2 text-xs font-semibold text-danger">
            <Icon name="alert" size={15} />
            <span>Détail de l&apos;erreur</span>
          </p>
          <p className="mt-2 whitespace-pre-wrap break-words font-mono text-[11.5px] leading-relaxed text-danger">
            {job.errorMessage}
          </p>
        </div>
      ) : null}

      <details className="group mt-4 border-t border-line pt-4">
        <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-medium text-muted transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
          <Icon
            name="chevronRight"
            size={14}
            className="transition-transform group-open:rotate-90"
          />
          <span>Voir le script, la description et les tags</span>
        </summary>
        <div className="mt-4 space-y-4 rounded-2xl bg-panel-2 p-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Description YouTube</p>
            <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
              {job.description}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Script de voix off</p>
            <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
              {job.voiceoverScript}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Tags</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {job.tags.map((tag) => (
                  <span key={tag} className="badge badge-neutral">
                    {tag}
                  </span>
                ))}
              </div>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Requêtes visuelles Pixabay
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {job.pixabaySearchQueries.map((query) => (
                  <span key={query} className="badge badge-neutral font-mono text-[10.5px]">
                    {query}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </details>
    </article>
  );
}
