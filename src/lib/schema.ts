/**
 * Schéma Turso (libSQL / SQLite). Toutes les instructions sont idempotentes :
 * elles sont exécutées automatiquement au premier accès à la base, ou via
 * `npm run db:init`.
 */
export const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS agent_settings (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    is_active INTEGER NOT NULL DEFAULT 1,
    niche TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'fr',
    format TEXT NOT NULL DEFAULT 'vertical',
    voice TEXT NOT NULL DEFAULT 'fr-FR-DeniseNeural',
    mode TEXT NOT NULL DEFAULT 'approval',
    videos_per_day INTEGER NOT NULL DEFAULT 1,
    preferred_times TEXT NOT NULL DEFAULT '["18:00"]',
    timezone TEXT NOT NULL DEFAULT 'Africa/Porto-Novo',
    target_duration_sec INTEGER NOT NULL DEFAULT 60,
    image_count INTEGER NOT NULL DEFAULT 1,
    platforms TEXT NOT NULL DEFAULT '["youtube"]',
    dry_run INTEGER NOT NULL DEFAULT 0,
    character_name TEXT NOT NULL DEFAULT 'Nova',
    character_color TEXT NOT NULL DEFAULT 'bleu',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS youtube_accounts (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL DEFAULT 'youtube',
    channel_id TEXT,
    channel_title TEXT,
    channel_thumbnail TEXT,
    access_token_enc TEXT NOT NULL,
    refresh_token_enc TEXT,
    token_expires_at TEXT NOT NULL,
    scopes TEXT NOT NULL DEFAULT '',
    token_error TEXT,
    connected_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_states (
    state TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    tags TEXT NOT NULL,
    voiceover_script TEXT NOT NULL,
    pixabay_search_queries TEXT NOT NULL,
    language TEXT NOT NULL,
    niche TEXT NOT NULL,
    format TEXT NOT NULL,
    voice TEXT NOT NULL,
    mode TEXT NOT NULL,
    status TEXT NOT NULL,
    youtube_video_id TEXT,
    youtube_url TEXT,
    error_message TEXT,
    workflow_run_id TEXT,
    schedule_key TEXT,
    scheduled_for TEXT,
    approved_at TEXT,
    published_at TEXT,
    target_duration_sec INTEGER NOT NULL DEFAULT 60,
    image_count INTEGER NOT NULL DEFAULT 1,
    platforms TEXT NOT NULL DEFAULT '["youtube"]',
    dry_run INTEGER NOT NULL DEFAULT 0,
    character_name TEXT NOT NULL DEFAULT 'Nova',
    character_color TEXT NOT NULL DEFAULT 'bleu',
    content_json TEXT,
    qa_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_user_schedule
    ON jobs(user_id, schedule_key)`,
  `CREATE INDEX IF NOT EXISTS idx_jobs_user_created
    ON jobs(user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_jobs_user_status
    ON jobs(user_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_jobs_created
    ON jobs(created_at)`,
  `CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job_id TEXT,
    type TEXT NOT NULL,
    level TEXT NOT NULL DEFAULT 'info',
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_activities_user_created
    ON activities(user_id, created_at DESC)`,
];

/**
 * Migrations idempotentes pour les bases existantes. Chaque instruction est
 * exécutée dans un try/catch : l'erreur « duplicate column name » est ignorée.
 */
export const SCHEMA_MIGRATIONS: string[] = [
  "ALTER TABLE agent_settings ADD COLUMN target_duration_sec INTEGER NOT NULL DEFAULT 60",
  "ALTER TABLE agent_settings ADD COLUMN image_count INTEGER NOT NULL DEFAULT 1",
  `ALTER TABLE agent_settings ADD COLUMN platforms TEXT NOT NULL DEFAULT '["youtube"]'`,
  "ALTER TABLE agent_settings ADD COLUMN dry_run INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE agent_settings ADD COLUMN character_name TEXT NOT NULL DEFAULT 'Nova'",
  "ALTER TABLE agent_settings ADD COLUMN character_color TEXT NOT NULL DEFAULT 'bleu'",
  "ALTER TABLE jobs ADD COLUMN target_duration_sec INTEGER NOT NULL DEFAULT 60",
  "ALTER TABLE jobs ADD COLUMN image_count INTEGER NOT NULL DEFAULT 1",
  `ALTER TABLE jobs ADD COLUMN platforms TEXT NOT NULL DEFAULT '["youtube"]'`,
  "ALTER TABLE jobs ADD COLUMN dry_run INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE jobs ADD COLUMN character_name TEXT NOT NULL DEFAULT 'Nova'",
  "ALTER TABLE jobs ADD COLUMN character_color TEXT NOT NULL DEFAULT 'bleu'",
  "ALTER TABLE jobs ADD COLUMN content_json TEXT",
  "ALTER TABLE jobs ADD COLUMN qa_json TEXT",
];

/** Nombre de jours de conservation de l'artefact vidéo en attente de validation. */
export const APPROVAL_ARTIFACT_RETENTION_DAYS = 30;
