import { JOB_STATUS_LABELS, type JobStatus } from "@/lib/constants";

const TONES: Record<JobStatus, string> = {
  scheduled: "badge-info",
  queued: "badge-neutral",
  generating: "badge-info",
  awaiting_approval: "badge-warn",
  uploading: "badge-info",
  published: "badge-ok",
  failed: "badge-danger",
  rejected: "badge-neutral",
  blocked: "badge-danger",
};

export function StatusBadge({ status }: { status: JobStatus }) {
  return (
    <span className={`badge ${TONES[status]}`}>
      <span className="badge-dot" aria-hidden="true" />
      {JOB_STATUS_LABELS[status]}
    </span>
  );
}
