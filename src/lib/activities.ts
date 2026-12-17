import { newId } from "./crypto";
import { dbExecute, firstRow, rowsToObjects } from "./db";
import type { Activity } from "./types";

interface ActivityRow {
  id: string;
  user_id: string;
  job_id: string | null;
  type: string;
  level: string;
  message: string;
  created_at: string;
}

function mapActivityRow(row: ActivityRow): Activity {
  const level =
    row.level === "success" ||
    row.level === "warning" ||
    row.level === "error"
      ? row.level
      : "info";
  return {
    id: row.id,
    userId: row.user_id,
    jobId: row.job_id,
    type: row.type,
    level,
    message: row.message,
    createdAt: row.created_at,
  };
}

export interface LogActivityInput {
  userId: string;
  jobId?: string | null;
  type: string;
  level?: Activity["level"];
  message: string;
}

/** Journalise une activité. N'échoue jamais la requête principale. */
export async function logActivity(input: LogActivityInput): Promise<void> {
  try {
    await dbExecute(
      `INSERT INTO activities (id, user_id, job_id, type, level, message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        newId(),
        input.userId,
        input.jobId ?? null,
        input.type,
        input.level ?? "info",
        input.message.slice(0, 1200),
        new Date().toISOString(),
      ],
    );
  } catch (error) {
    console.error(
      "[AutoCM] Impossible d'enregistrer l'activité :",
      error instanceof Error ? error.message : "erreur inconnue",
    );
  }
}

export async function listRecentActivities(
  userId: string,
  limit = 8,
): Promise<Activity[]> {
  const result = await dbExecute(
    `SELECT id, user_id, job_id, type, level, message, created_at
     FROM activities
     WHERE user_id = ?
     ORDER BY created_at DESC
     LIMIT ?`,
    [userId, limit],
  );
  return rowsToObjects<ActivityRow>(result).map(mapActivityRow);
}

export async function getLatestActivityForJob(
  userId: string,
  jobId: string,
): Promise<Activity | null> {
  const result = await dbExecute(
    `SELECT id, user_id, job_id, type, level, message, created_at
     FROM activities
     WHERE user_id = ? AND job_id = ?
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId, jobId],
  );
  const row = firstRow<ActivityRow>(result);
  return row ? mapActivityRow(row) : null;
}
