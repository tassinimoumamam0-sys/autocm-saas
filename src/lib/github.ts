import { ConfigurationError } from "./env";

export type WorkflowAction = "generate" | "approve";

export class GitHubDispatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitHubDispatchError";
  }
}

const WORKFLOW_FILE = "youtube-pipeline.yml";
const WORKFLOW_REF = "main";

function getGitHubConfig(): { owner: string; repo: string; token: string } {
  const owner = process.env.GITHUB_OWNER?.trim();
  const repo = process.env.GITHUB_REPO?.trim();
  const token = process.env.GITHUB_ACTIONS_TOKEN?.trim();
  const missing: string[] = [];
  if (!owner) missing.push("GITHUB_OWNER");
  if (!repo) missing.push("GITHUB_REPO");
  if (!token) missing.push("GITHUB_ACTIONS_TOKEN");
  if (!owner || !repo || !token) {
    throw new ConfigurationError(
      `Configuration GitHub incomplète : ${missing.join(", ")}.`,
      missing,
    );
  }
  return { owner, repo, token };
}

function describeNetworkError(error: unknown): string {
  if (!(error instanceof Error)) return "erreur réseau";
  const cause = (error as Error & { cause?: unknown }).cause;
  if (cause && typeof cause === "object" && "code" in cause) {
    const code = (cause as { code?: unknown }).code;
    if (typeof code === "string") return `${error.name} (${code})`;
  }
  return error.name;
}

async function readGitHubError(response: Response): Promise<string> {
  try {
    const data: unknown = await response.json();
    if (data && typeof data === "object" && "message" in data) {
      const message = (data as { message?: unknown }).message;
      if (typeof message === "string") {
        return message.replace(/\s+/g, " ").trim().slice(0, 300);
      }
    }
  } catch {
    // Corps non JSON : on garde le code HTTP.
  }
  return "";
}

/**
 * Déclenche le workflow GitHub Actions `youtube-pipeline.yml` (branche main).
 * Seul l'identifiant de tâche est transmis : aucun secret ne part vers GitHub.
 */
export async function dispatchYouTubeWorkflow(input: {
  jobId: string;
  action: WorkflowAction;
}): Promise<void> {
  const { owner, repo, token } = getGitHubConfig();
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo,
  )}/actions/workflows/${WORKFLOW_FILE}/dispatches`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
        "User-Agent": "AutoCM",
      },
      body: JSON.stringify({
        ref: WORKFLOW_REF,
        inputs: {
          job_id: input.jobId,
          action: input.action,
        },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new GitHubDispatchError(
      `Impossible de joindre l'API GitHub (${describeNetworkError(error)}).`,
    );
  }

  if (response.status === 204) return;

  const detail = await readGitHubError(response);
  let hint = "";
  if (response.status === 401) {
    hint = " Jeton GitHub invalide ou expiré.";
  } else if (response.status === 403) {
    hint = " Le jeton n'a pas la permission Actions: Read and write sur ce dépôt.";
  } else if (response.status === 404) {
    hint = " Dépôt ou workflow introuvable sur la branche main.";
  } else if (response.status === 422) {
    hint = " Le workflow n'accepte pas les entrées job_id/action ou la branche main est absente.";
  }
  throw new GitHubDispatchError(
    `GitHub a refusé le déclenchement (HTTP ${response.status}).${hint}${
      detail ? ` Détail : ${detail}` : ""
    }`,
  );
}
