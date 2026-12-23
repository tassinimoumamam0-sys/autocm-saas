# AutoCM Multi-Réseaux — Livrable A : inventaire des clés, tokens et dépendances

Statut : **Gratuit** = aucun paiement, sans carte bancaire. **Freemium** = offre gratuite limitée, un plan payant peut lever la limite. **Payant** = carte bancaire requise.

## 1. Variables d'environnement (Vercel + GitHub Actions)

| Élément | Rôle | Statut | Obligatoire |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | URL HTTPS publique de l'application (OAuth, callbacks) | Gratuit | Oui |
| `AUTH_SECRET` | Signature des sessions + chiffrement AES-256-GCM des jetons | Gratuit (généré) | Oui |
| `TURSO_DATABASE_URL` | Base libSQL cloud | Gratuit (plan free Turso) | Oui |
| `TURSO_AUTH_TOKEN` | Jeton d'accès Turso | Gratuit | Oui |
| `GEMINI_API_KEY` | LLM Gemini 2.5 Flash (scripts, recherche de sujet, SEO) | Freemium (quota gratuit journalier) | Oui |
| `CRON_SECRET` | Protège `/api/cron`, `/api/automation/*` et callbacks | Gratuit (généré) | Oui |
| `GITHUB_OWNER` | Propriétaire du dépôt exécutant le workflow | Gratuit | Oui |
| `GITHUB_REPO` | Nom du dépôt du workflow | Gratuit | Oui |
| `GITHUB_ACTIONS_TOKEN` | PAT fine-grained pour `workflow_dispatch` | Gratuit | Oui |
| `GOOGLE_CLIENT_ID` | OAuth Google / YouTube | Gratuit | Oui |
| `GOOGLE_CLIENT_SECRET` | Secret OAuth Google | Gratuit | Oui |
| `IMAGE_PROVIDER` | Fournisseur d'images IA (`pollinations` par défaut, `huggingface` optionnel) | Gratuit (Pollinations) / Freemium (HF) | Non |
| `HF_TOKEN` | Jeton Hugging Face Inference (images, si `IMAGE_PROVIDER=huggingface`) | Freemium (quota mensuel gratuit) | Non |
| `POLLINATIONS_TOKEN` | Jeton optionnel Pollinations (images plus rapides, sans file) | Freemium | Non |
| `TIKTOK_ACCESS_TOKEN` | Content Posting API TikTok (cross-post) | Gratuit sous validation d'app | Non |
| `TIKTOK_PRIVACY_STATUS` | `SELF_ONLY`, `PUBLIC_TO_EVERYONE`, `MUTUAL_FOLLOW_FRIENDS` | Gratuit | Non |
| `FACEBOOK_PAGE_ID` | Page Facebook cible pour Reels | Gratuit | Non |
| `FACEBOOK_PAGE_ACCESS_TOKEN` | Jeton de page (Graph API `video_reels`) | Gratuit sous validation d'app | Non |
| `DRY_RUN` | `1` = simulation globale sans publication réelle (Vercel + Actions) | Gratuit | Non |
| `RESEARCH_RSS_FEEDS` | Flux RSS supplémentaires séparés par des virgules | Gratuit | Non |
| `APP_URL` | Secret/Variable GitHub Actions = `NEXT_PUBLIC_APP_URL` | Gratuit | Oui (Actions) |
| `YOUTUBE_PRIVACY_STATUS` | `public`, `unlisted` ou `private` | Gratuit | Non (défaut `public`) |
| `PIXABAY_API_KEY` | Ancienne source de clips — **plus utilisée** (remplacée par les images IA) | Gratuit | Non (legacy) |

## 2. Services et dépendances logicielles

| Élément | Usage | Statut |
| --- | --- | --- |
| Next.js 16 + React 19 + Tailwind 4 | Interface et API | Gratuit / open-source |
| `@libsql/client` | Accès Turso | Gratuit / open-source |
| Turso | Base de données | Freemium (plan free sans carte) |
| Vercel Hobby | Hébergement Next.js | Freemium (fonctions 60 s, sans carte) |
| GitHub Actions (dépôt public) | Rendu vidéo, TTS, FFmpeg | Gratuit (minutes illimitées en public) |
| FFmpeg + FFprobe | Montage, Ken Burns, ASS, miniatures | Gratuit / open-source |
| edge-tts | Voix off neuronales Microsoft | Gratuit (non officiel, sans clé) |
| gTTS | Repli voix off | Gratuit |
| Pollinations.ai (`image.pollinations.ai`) | Génération d'images IA (visuels, miniatures, posts) | Gratuit, sans clé (file d'attente, usage raisonnable) |
| Hugging Face Inference Providers | Alternative images IA (FLUX.1-schnell, SDXL) | Freemium (crédits mensuels gratuits) |
| Google Gemini 2.5 Flash | Recherche/scénario/SEO JSON strict | Freemium (quota gratuit, limites RPM/RPD) |
| YouTube Data API v3 | Envoi vidéos + miniatures | Gratuit (10 000 unités/jour, ~6 uploads/jour) |
| Google News RSS + flux RSS | Agent Veille & Viralité | Gratuit, sans clé |
| TikTok Content Posting API | Cross-post TikTok | Gratuit, **app à faire auditer** (sinon brouillon privé) |
| Meta Graph API (Reels) | Cross-post Facebook Reels | Gratuit, **App Review + page token** requis |
| cron-job.org | Planificateur toutes les 15 min | Gratuit |
| Python 3.12 + `requests` | Moteur de rendu Actions | Gratuit / open-source |
| `tsx` + `node:test` | Tests unitaires par agent | Gratuit / open-source |

## 3. Limites à connaître

- **Gemini** : quota gratuit par minute/jour ; l'orchestrateur réessaie (2 tentatives) puis bloque la tâche si le quota est dépassé.
- **YouTube Data API** : 1 600 unités par upload → ~6 vidéos/jour maximum par projet. Le quota AutoCM (1–5/jour) reste compatible.
- **Pollinations** : pas de clé, mais file d'attente et limitation informelle. Le moteur réessaie (modèles `flux` puis `turbo`). Pour un usage intensif, basculer `IMAGE_PROVIDER=huggingface` avec `HF_TOKEN`.
- **TikTok / Meta** : sans application auditée, la publication publique est refusée ou reste privée. La tâche enregistre le motif exact et continue sur YouTube.
- **Vercel Hobby** : 60 s max par fonction ; le rendu reste dans GitHub Actions (45 min).
