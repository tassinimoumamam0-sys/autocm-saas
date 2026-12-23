# AutoCM Multi-Réseaux — Livrable B : obtention des variables de configuration

> Ne jamais écrire de valeur réelle dans le dépôt. Utiliser `.env.local` en local et **Vercel → Settings → Environment Variables** en production, puis redéployer.

## `NEXT_PUBLIC_APP_URL`
- Valeur : URL HTTPS Vercel (ex. `https://autocm-saas.vercel.app`), sans slash final.
- Piège : modification = redéploiement obligatoire + mise à jour de l'URI OAuth.

## `AUTH_SECRET`
- Générer : `openssl rand -base64 48`.
- Piège : 32 caractères minimum. Le changer invalide sessions et jetons YouTube chiffrés.

## `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN`
- Portail : https://app.turso.tech → **Create database** (plan gratuit).
- Chemin : base → **Connect** → onglet `.env` → copier l'URL, puis **Tokens → Create token**.
- CLI : `turso db create autocm`, `turso db show autocm --url`, `turso db tokens create autocm`.
- Piège : le schéma est créé/migré automatiquement au premier accès, ou via `npm run db:init`.

## `GEMINI_API_KEY`
- Portail : https://aistudio.google.com/apikey → **Create API key**.
- Piège : quota gratuit limité (429). L'orchestrateur réessaie puis bloque la tâche proprement.

## `CRON_SECRET`
- Générer : `openssl rand -hex 32`.
- À déclarer à l'identique : Vercel, secret GitHub `CRON_SECRET`, en-tête cron-job.org `Authorization: Bearer <valeur>`.
- Piège : 24 caractères minimum.

## `GITHUB_OWNER` / `GITHUB_REPO`
- Propriétaire et nom du dépôt contenant `.github/workflows/youtube-pipeline.yml`, branche `main`.

## `GITHUB_ACTIONS_TOKEN`
- Portail : https://github.com/settings/personal-access-tokens → **Fine-grained tokens**.
- Permissions : dépôt AutoCM uniquement ; **Contents: Read**, **Actions: Read and write**, **Metadata: Read**.
- Piège : sans ces permissions → 403 (Actions) ou 404 (dépôt non sélectionné).

## `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`
- Portail : https://console.cloud.google.com → sélectionner un projet.
- 1) **APIs & Services → Library** → activer **YouTube Data API v3**.
- 2) **OAuth consent screen** : type Externe, scopes `youtube.upload` et `youtube.readonly`, ajouter votre Gmail en utilisateurs test (ou passer en Production).
- 3) **Credentials → Create credentials → OAuth client ID → Web application**.
- 4) **Authorized redirect URIs** : `${NEXT_PUBLIC_APP_URL}/api/auth/social/youtube/callback` (exactement, sans slash final).
- Piège : mode Test = renouvellement expiré après 7 jours ; `redirect_uri_mismatch` = URI différente ou délai de propagation.

## `IMAGE_PROVIDER`, `HF_TOKEN`, `POLLINATIONS_TOKEN` (optionnels)
- Défaut : `pollinations` (aucune clé).
- Alternative : https://huggingface.co/settings/tokens → jeton Read, puis `IMAGE_PROVIDER=huggingface` et `HF_TOKEN=hf_...`.
- Piège : Pollinations peut être lent (10–60 s/image) ; le moteur réessaie puis échoue proprement.

## TikTok (optionnel)
- Portail : https://developers.tiktok.com → **Manage apps → Connect an app**.
- Produits : **Content Posting API**, scopes `video.upload` / `video.publish`, soumettre l'app à audit.
- Variables : `TIKTOK_ACCESS_TOKEN`, `TIKTOK_PRIVACY_STATUS` (`SELF_ONLY` par défaut).
- Piège : sans audit, publication privée uniquement ; l'erreur exacte est journalisée et YouTube reste publié.

## Facebook Reels (optionnel)
- Portail : https://developers.facebook.com → **Create app** (Business), ajouter **Facebook Login** + **Graph API**.
- Scopes : `pages_manage_posts`, `pages_read_engagement`, `pages_show_list`, `publish_video`.
- Variables : `FACEBOOK_PAGE_ID`, `FACEBOOK_PAGE_ACCESS_TOKEN` (jeton de Page longue durée).
- Piège : App Review requise pour publier sur une Page publique ; jeton utilisateur ≠ jeton de Page.

## Côté GitHub Actions (Settings → Secrets and variables → Actions)
| Nom | Type | Valeur |
| --- | --- | --- |
| `CRON_SECRET` | Secret | identique à Vercel |
| `APP_URL` | Secret ou Variable | identique à `NEXT_PUBLIC_APP_URL` |
| `YOUTUBE_PRIVACY_STATUS` | Variable | `public` / `unlisted` / `private` |
| `TIKTOK_ACCESS_TOKEN` | Secret (option) | jeton TikTok |
| `TIKTOK_PRIVACY_STATUS` | Variable (option) | `SELF_ONLY` par défaut |
| `FACEBOOK_PAGE_ID` | Variable (option) | ID de page |
| `FACEBOOK_PAGE_ACCESS_TOKEN` | Secret (option) | jeton de page |
| `HF_TOKEN` / `POLLINATIONS_TOKEN` | Secret (option) | si fournisseur alternatif |
| `DRY_RUN` | Variable (option) | `1` pour simulation globale |

> `GITHUB_TOKEN` est fourni par GitHub. `TURSO_*`, `AUTH_SECRET`, `GEMINI_API_KEY`, `GOOGLE_CLIENT_*` restent uniquement sur Vercel.

## cron-job.org
- https://cron-job.org → **Create cronjob** → URL `${NEXT_PUBLIC_APP_URL}/api/cron`, toutes les 15 min, UTC, en-tête `Authorization: Bearer <CRON_SECRET>`.
