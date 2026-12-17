# AutoCM — automatisation YouTube 100 % cloud

AutoCM est une application SaaS personnelle qui crée et publie des vidéos YouTube sans aucune machine locale :

1. **Next.js 16 (App Router, TypeScript, Tailwind CSS 4)** pour l'interface et les API, déployée sur **Vercel**.
2. **Turso (libSQL)** pour stocker le compte, les réglages de l'agent, la chaîne YouTube, les tâches et l'activité.
3. **Google Gemini 2.5 Flash** pour générer un script, un titre, une description, des tags et des requêtes de vidéos.
4. **GitHub Actions** (gratuit, sans serveur) pour : voix off TTS gratuite, clips **Pixabay**, montage **FFmpeg** (H.264/AAC + sous-titres incrustés) et envoi sur **YouTube**.
5. **cron-job.org** (gratuit) pour appeler le planificateur `/api/cron` toutes les 15 minutes.

Toute l'interface est en français, avec thème clair/sombre, et ne montre jamais les valeurs des clés : uniquement leur état, vérifié côté serveur.

---

## 1. Fonctionnement

```text
                       ┌──────────────────────────────────────────────┐
                       │  cron-job.org (toutes les 15 min)            │
                       │  Authorization: Bearer <CRON_SECRET>         │
                       └───────────────────────┬──────────────────────┘
                                               ▼
┌──────────────┐   POST /api/generate   ┌──────────────────────────────────┐
│ Tableau de   │───────────────────────▶│ Next.js (Vercel)                 │
│ bord         │                        │  • agent actif ?                 │
│ « Générer    │                        │  • chaîne YouTube connectée ?    │
│ maintenant » │                        │  • quota du jour disponible ?    │
└──────────────┘                        │  • Gemini JSON strict            │
                                        │  • tâche Turso « queued »        │
                                        └───────────────┬──────────────────┘
                                                        │ workflow_dispatch
                                                        │ (jobId uniquement)
                                                        ▼
                                        ┌──────────────────────────────────┐
                                        │ GitHub Actions                   │
                                        │  youtube-pipeline.yml            │
                                        │  1. GET /api/automation/youtube  │
                                        │  2. voix off edge-tts / gTTS     │
                                        │  3. clips Pixabay                │
                                        │  4. FFmpeg H.264/AAC + ASS       │
                                        │  5. mode auto → upload YouTube   │
                                        │     mode validation → artefact   │
                                        │  6. POST …/callback (statut)     │
                                        └──────────────────────────────────┘
```

### Cycle de vie d'une tâche

| Statut | Signification |
| --- | --- |
| `scheduled` | Créneau futur calculé par le calendrier (non stocké en base). |
| `queued` | Tâche enregistrée dans Turso, en attente du workflow. |
| `generating` | Le workflow rend la vidéo (voix off, clips, montage). |
| `awaiting_approval` | Vidéo rendue, en attente de votre validation (mode « Validation avant publication »). |
| `uploading` | Envoi de la vidéo vers YouTube. |
| `published` | Vidéo publiée : URL YouTube enregistrée. |
| `failed` | Échec : le message exact est affiché dans la file d'attente. |
| `rejected` | Vidéo refusée par vous : elle ne sera jamais publiée. |

### Mode « Validation avant publication »

1. Le workflow rend la vidéo, puis l'archive comme **artefact GitHub** `autocm-<jobId>` (conservation **30 jours**).
2. Il appelle le callback `awaiting_approval` avec l'identifiant du run de rendu (`workflow_run_id`).
3. Dans **File d'attente**, vous cliquez sur **Approuver et publier** ou **Rejeter**.
4. Approuver redéclenche le workflow avec `action=approve` : il télécharge l'artefact du run de rendu via l'API GitHub (`actions: read`), puis publie sur YouTube.
5. Rejeter passe la tâche en `rejected`, définitivement.

### Mode « Publication automatique »

Le workflow rend la vidéo puis la publie directement sur YouTube avec le statut de confidentialité configuré (`YOUTUBE_PRIVACY_STATUS`, `public` par défaut).

### Planificateur

- Chaque agent actif possède un quota : `videosPerDay` (1 à 5) tâches créées entre minuit et minuit dans son fuseau (`Africa/Porto-Novo` par défaut).
- À chaque appel de `/api/cron`, les créneaux des horaires préférés arrivés à échéance dans une fenêtre de **55 minutes** sont traités (dates d'hier et d'aujourd'hui dans le fuseau de l'agent).
- Un index unique `(user_id, schedule_key)` au format `AAAA-MM-JJ|HH:MM` empêche tout doublon.
- Chaque créneau dû déclenche une génération Gemini complète, puis une tâche et un workflow.

---

## 2. Arborescence

```text
autocm/
├── .env.example
├── .github/
│   └── workflows/
│       └── youtube-pipeline.yml      # workflow_dispatch : rendu, artefact, publication, échec
├── .gitignore
├── README.md
├── next.config.ts
├── package.json
├── postcss.config.mjs
├── requirements.txt                  # edge-tts, gTTS, requests (versions épinglées)
├── tsconfig.json
├── scripts/
│   ├── init-db.ts                    # npm run db:init (crée les tables Turso)
│   └── render_video.py               # run | finalize-approval | report-failure
└── src/
    ├── app/
    │   ├── globals.css               # thème clair/sombre, composants CSS
    │   ├── layout.tsx                # racine, thème initial sans flash
    │   ├── (auth)/
    │   │   ├── login/page.tsx
    │   │   └── setup/page.tsx        # création du compte propriétaire unique
    │   ├── (app)/
    │   │   ├── layout.tsx            # session obligatoire + coque de navigation
    │   │   ├── page.tsx              # tableau de bord
    │   │   ├── queue/page.tsx        # calendrier + file d'attente
    │   │   ├── accounts/page.tsx     # connexion YouTube + URI OAuth
    │   │   └── settings/page.tsx     # réglages de l'agent
    │   └── api/
    │       ├── auth/
    │       │   ├── setup/route.ts
    │       │   ├── login/route.ts
    │       │   ├── logout/route.ts
    │       │   └── social/youtube/
    │       │       ├── route.ts                  # GET (OAuth) + DELETE (déconnexion)
    │       │       └── callback/route.ts         # GET retour Google
    │       ├── agent/route.ts                    # GET + PATCH réglages
    │       ├── agent/toggle/route.ts             # POST actif / pause
    │       ├── generate/route.ts                 # POST « Générer maintenant »
    │       ├── cron/route.ts                     # GET + POST planificateur
    │       ├── jobs/[id]/
    │       │   ├── approve/route.ts
    │       │   ├── reject/route.ts
    │       │   └── retry/route.ts
    │       └── automation/youtube/
    │           ├── route.ts                      # GET tâche (workflow)
    │           ├── token/route.ts                # POST jeton YouTube valide
    │           └── callback/route.ts             # POST statuts du workflow
    ├── components/                   # coque, navigation, formulaires, boutons, icônes…
    └── lib/
        ├── activities.ts             # journal d'activité
        ├── agent.ts                  # réglages + validation
        ├── auth.ts                   # compte propriétaire, sessions, rate limit
        ├── automation-auth.ts        # vérification Bearer CRON_SECRET
        ├── callback.ts               # machine d'état des callbacks workflow
        ├── constants.ts              # langues, formats, voix, fuseaux, statuts
        ├── crypto.ts                 # AES-256-GCM, HMAC session, scrypt, aléas
        ├── db.ts                     # client Turso + schéma paresseux
        ├── env.ts                    # vérification des 12 variables, URL publique
        ├── gemini.ts                 # génération JSON stricte
        ├── github.ts                 # workflow_dispatch
        ├── http.ts                   # réponses API, contrôle d'origine
        ├── jobs.ts                   # quota, créneaux, cron, transitions
        ├── schema.ts                 # tables + index SQL
        ├── time.ts                   # fuseaux, dates, libellés
        ├── types.ts
        └── youtube.ts                # OAuth Google, chiffrement, rafraîchissement
```

---

## 3. Prérequis (tous gratuits, sans carte bancaire)

| Service | Usage | Offre gratuite |
| --- | --- | --- |
| [Vercel](https://vercel.com) | Hébergement Next.js + API | Hobby |
| [Turso](https://turso.tech) | Base de données libSQL | Plan gratuit |
| [Google AI Studio](https://aistudio.google.com/apikey) | Clé Gemini (`gemini-2.5-flash`) | Quota gratuit |
| [Pixabay](https://pixabay.com/api/docs/) | Clips vidéo libres de droits | Clé API gratuite |
| [GitHub](https://github.com) | Dépôt + Actions (rendu vidéo) | Minutes gratuites (dépôt public : illimité) |
| [Google Cloud Console](https://console.cloud.google.com/) | OAuth YouTube Data API v3 | Gratuit (quota API) |
| [cron-job.org](https://cron-job.org) | Planificateur toutes les 15 min | Gratuit |

Pour le développement local : **Node.js ≥ 20.9** (npm inclus). Python, FFmpeg et les dépendances Python ne sont **pas** nécessaires sur votre machine : ils ne servent que dans GitHub Actions.

---

## 4. Variables d'environnement

Les 12 variables à configurer sur **Vercel** (Production) sont décrites dans `.env.example`.

| Variable | Où la définir | Rôle / obtention |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | Vercel | URL HTTPS publique de l'app, sans slash final (ex. `https://autocm.vercel.app`). Sert à l'URI OAuth et aux rappels. |
| `AUTH_SECRET` | Vercel | **32 caractères minimum**. Signe les sessions (HMAC-SHA256) et dérive la clé AES-256-GCM des jetons YouTube. Générer : `openssl rand -base64 48`. |
| `TURSO_DATABASE_URL` | Vercel | URL de la base : `libsql://<nom>-<compte>.turso.io`. |
| `TURSO_AUTH_TOKEN` | Vercel | Jeton d'accès Turso pour cette base. |
| `GEMINI_API_KEY` | Vercel | Clé Google AI Studio pour Gemini. |
| `PIXABAY_API_KEY` | Vercel **et** secret GitHub Actions | Clé API Pixabay (page « API docs » après connexion). |
| `CRON_SECRET` | Vercel, secret GitHub Actions, en-tête cron-job.org | **24 caractères minimum** (32 recommandés). Générer : `openssl rand -hex 32`. Protège `/api/cron`, les routes `/api/automation/*` et les callbacks. |
| `GITHUB_OWNER` | Vercel | Propriétaire du dépôt (compte ou organisation). |
| `GITHUB_REPO` | Vercel | Nom du dépôt contenant `.github/workflows/youtube-pipeline.yml`. |
| `GITHUB_ACTIONS_TOKEN` | Vercel | Jeton permettant à Vercel de déclencher le workflow. Fine-grained PAT limité à ce dépôt avec **Actions : Read and write** et **Contents : Read**. |
| `GOOGLE_CLIENT_ID` | Vercel | ID client OAuth « Application Web » (se termine par `.apps.googleusercontent.com`). |
| `GOOGLE_CLIENT_SECRET` | Vercel | Secret du client OAuth Google. |

Variables **supplémentaires**, côté GitHub Actions uniquement :

| Nom | Type GitHub | Rôle |
| --- | --- | --- |
| `APP_URL` | Secret **ou** Variable | Même valeur que `NEXT_PUBLIC_APP_URL`. Le workflow lit `vars.APP_URL` puis `secrets.APP_URL`. |
| `YOUTUBE_PRIVACY_STATUS` | Variable (optionnelle) | `public` (défaut), `unlisted` ou `private`. |

> `GITHUB_TOKEN` dans le workflow est fourni automatiquement par GitHub. Ne le créez pas.
> `GEMINI_API_KEY`, `TURSO_*`, `AUTH_SECRET` et `GOOGLE_CLIENT_*` ne doivent **jamais** être ajoutés aux secrets GitHub Actions : seul Vercel en a besoin.

---

## 5. Installation et test en local (optionnel)

```bash
npm install
cp .env.example .env.local   # puis renseignez les variables
npm run dev
```

Ouvrez `http://localhost:3000` : vous êtes redirigé vers `/setup` pour créer le compte propriétaire (e-mail + mot de passe de 8 caractères minimum). Une fois connecté, vous arrivez sur le tableau de bord.

- Les tables sont créées automatiquement au premier accès à la base (`ensureSchema`). Vous pouvez aussi les créer explicitement :

  ```bash
  npm run db:init
  ```

- Avec `NEXT_PUBLIC_APP_URL=http://localhost:3000`, l'URI OAuth locale est `http://localhost:3000/api/auth/social/youtube/callback`. Pour que le workflow GitHub Actions joigne votre serveur local, il faudrait un tunnel public ; en pratique, testez le flux complet sur Vercel.

Commandes utiles :

| Commande | Effet |
| --- | --- |
| `npm run dev` | Serveur de développement |
| `npm run typecheck` | Vérification TypeScript (`tsc --noEmit`) |
| `npm run build` | Build de production |
| `npm run start` | Démarre le build |
| `npm run db:init` | Applique le schéma Turso (nécessite Turso dans l'environnement) |

---

## 6. Base de données Turso

1. Créez une base dans le tableau de bord Turso (ou avec la CLI) :

   ```bash
   turso db create autocm
   turso db show autocm --url          # → TURSO_DATABASE_URL
   turso db tokens create autocm       # → TURSO_AUTH_TOKEN
   ```

2. Renseignez `TURSO_DATABASE_URL` et `TURSO_AUTH_TOKEN` dans Vercel.
3. Le schéma est créé automatiquement au premier chargement de l'application. Pour le créer à l'avance depuis votre machine :

   ```bash
   # .env.local contient TURSO_DATABASE_URL et TURSO_AUTH_TOKEN
   npm run db:init
   ```

Tables créées : `users`, `agent_settings`, `youtube_accounts`, `oauth_states`, `jobs`, `activities`, avec les index associés (dont l'index unique anti-doublon `idx_jobs_user_schedule`).

---

## 7. Déploiement sur Vercel

1. Poussez ce projet sur un dépôt GitHub **public ou privé**, branche **`main`**.
   > Le code déclenche le workflow sur la branche `main` (`WORKFLOW_REF` dans `src/lib/github.ts`). Si votre branche par défaut porte un autre nom, renommez-la `main` ou modifiez cette constante (et le workflow).
2. Sur Vercel : **Add New… → Project**, importez le dépôt. Framework détecté : **Next.js**. Aucune commande de build personnalisée n'est nécessaire.
3. Dans **Settings → Environment Variables**, ajoutez les 12 variables du tableau ci-dessus pour **Production** (au minimum). Ne mettez pas de slash final à `NEXT_PUBLIC_APP_URL`.
4. Déployez. Si vous avez d'abord déployé sans connaître l'URL, mettez à jour `NEXT_PUBLIC_APP_URL` puis **redéployez** (les variables publiques sont intégrées au build et l'URI OAuth en dépend).
5. Ouvrez `https://<votre-domaine>/setup` et créez le compte propriétaire.
6. Le tableau de bord affiche l'état des 12 variables : tout doit être vert avant de continuer.

---

## 8. Google Cloud Console et YouTube OAuth

1. Dans [Google Cloud Console](https://console.cloud.google.com/), créez ou sélectionnez un projet.
2. **APIs & Services → Bibliothèque** : cherchez **YouTube Data API v3** et cliquez sur **Activer**.
3. **APIs & Services → Écran de consentement OAuth** :
   - Type d'utilisateur : **Externe**.
   - Renseignez le nom de l'application, l'e-mail d'assistance et l'e-mail du développeur.
   - Ajoutez les scopes `.../auth/youtube.upload` et `.../auth/youtube.readonly` (ils sont aussi demandés dynamiquement par l'application).
   - En mode **Test**, ajoutez votre adresse Gmail dans **Utilisateurs test**. Attention : en mode Test, Google fait expirer le jeton de rafraîchissement au bout de **7 jours** ; passez l'application en **Production** (ou reconnectez la chaîne) pour un fonctionnement durable.
4. **APIs & Services → Identifiants → Créer des identifiants → ID client OAuth** :
   - Type d'application : **Application Web**.
   - **URI de redirection autorisés** — ajoutez exactement, sans slash final :

     ```text
     https://<votre-domaine-vercel>/api/auth/social/youtube/callback
     ```

     Soit `${NEXT_PUBLIC_APP_URL}/api/auth/social/youtube/callback`. La page **Mes comptes** de l'application affiche cette URI avec un bouton **Copier**.
   - Les origines JavaScript autorisées ne sont pas nécessaires (flux serveur).
5. Copiez le **Client ID** et le **Client Secret** dans Vercel (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`), ajoutez aussi l'URI exacte ci-dessus, puis **redéployez**.
6. Dans AutoCM : **Mes comptes → Connecter ma chaîne YouTube**. Autorisez le compte Google propriétaire de la chaîne, choisissez la chaîne, puis revenez sur AutoCM (`/accounts?youtube=connected`).
7. Les jetons sont chiffrés (AES-256-GCM) et stockés dans Turso. L'application les rafraîchit automatiquement lorsqu'ils expirent dans moins de 2 minutes ou avant chaque envoi. En cas d'échec, la chaîne passe en « Reconnexion requise ».

---

## 9. Dépôt GitHub et secrets GitHub Actions

Le workflow `.github/workflows/youtube-pipeline.yml` doit être présent sur la branche `main`.

1. Poussez le projet sur GitHub (branche `main`).
2. Dans le dépôt : **Settings → Secrets and variables → Actions**.
   - Onglet **Secrets** : ajoutez `CRON_SECRET`, `PIXABAY_API_KEY`, et `APP_URL` (ou, à la place, une **Variable** `APP_URL`).
   - Onglet **Variables** : ajoutez éventuellement `YOUTUBE_PRIVACY_STATUS` = `public`, `unlisted` ou `private`.
3. Vérifiez que les Actions sont autorisées : **Settings → Actions → General → Allow all actions**. Le workflow déclare lui-même `permissions: contents: read` et `actions: read` (nécessaire pour télécharger l'artefact en mode validation).
4. Le workflow effectue :
   - `actions/checkout@v7`, `actions/setup-python@v7` (Python 3.12), installation de `ffmpeg`, `fonts-dejavu-core` et des paquets de `requirements.txt` (`edge-tts==7.4.2`, `gTTS==2.5.4`, `requests==2.34.2`) ;
   - `python scripts/render_video.py run` : lit la tâche via `GET /api/automation/youtube?jobId=...`, génère la voix off (edge-tts, repli gTTS), télécharge les clips Pixabay, écrit les sous-titres ASS, monte la vidéo avec FFmpeg puis, selon le mode, publie ou passe en attente de validation ;
   - en mode validation : `actions/upload-artifact@v7` (artefact `autocm-<jobId>`, 30 jours) puis `finalize-approval` ;
   - en cas d'échec : `report-failure` envoie le message exact à AutoCM. Si la vidéo a déjà été publiée sur YouTube, le statut `published` est renvoyé et la tâche n'est jamais marquée en échec à tort.
5. Aucun secret n'est passé au workflow par Vercel : le workflow reçoit seulement `job_id` et `action`, puis lit la tâche via l'API protégée par `CRON_SECRET`.

---

## 10. Planification avec cron-job.org

1. Créez un compte sur [cron-job.org](https://cron-job.org) et un nouveau cron job.
2. **URL** : `https://<votre-domaine-vercel>/api/cron` (la route accepte `GET` et `POST`).
3. **Planification** : toutes les **15 minutes** (par ex. `*/15 * * * *`), fuseau **UTC**.
4. Onglet **En-têtes / Headers** : ajoutez

   ```text
   Authorization: Bearer <CRON_SECRET>
   ```

   avec exactement la même valeur que `CRON_SECRET` sur Vercel et dans GitHub Actions.
5. Activez le cron job. Sans en-tête valide, `/api/cron` répond `401` ; si `CRON_SECRET` est absent du serveur, il répond `503`.

À chaque appel, la route traite les créneaux arrivés à échéance dans les 55 dernières minutes, pour tous les agents actifs ; les créneaux déjà traités sont ignorés.

---

## 11. Réglages de l'agent

- **Niche** : par défaut, opportunités locales au Bénin et en Afrique de l'Ouest (opportunités économiques, énergie, agents IA, visibilité des entreprises locales). Modifiable (10 à 600 caractères).
- **Langue** : Français ou English (s'applique aux titres, descriptions, tags et voix off ; les requêtes Pixabay restent en anglais).
- **Format** : Vertical — Shorts (1080 × 1920) ou Horizontal — 16:9 (1920 × 1080). Le script est adapté : 105–155 mots en vertical, 330–500 mots en horizontal.
- **Voix** : Denise, Henri (FR), Jenny, Guy (EN) via `edge-tts` (repli `gTTS`).
- **Rythme** : 1 à 5 vidéos par jour, avec un horaire par vidéo (par défaut 1 vidéo à 18:00 ; ajouter des vidéos complète avec 08:00, 12:00, 20:00, 21:00).
- **Fuseau horaire** : `Africa/Porto-Novo` par défaut (Bénin, UTC+1).
- **Mode** : Validation avant publication (défaut) ou Publication automatique.

Le bouton **Générer maintenant** exige : agent actif, chaîne YouTube connectée (jeton valide), 12 variables serveur valides et quota du jour non épuisé. Chaque génération consomme une unité de quota.

---

## 12. Routes API

| Route | Méthode | Accès | Rôle |
| --- | --- | --- | --- |
| `/api/auth/setup` | POST | Public (une seule fois) | Crée le compte propriétaire et ouvre la session. |
| `/api/auth/login` | POST | Public (rate limit) | Connexion par e-mail + mot de passe. |
| `/api/auth/logout` | POST | Public | Efface le cookie de session. |
| `/api/auth/social/youtube` | GET | Session | Redirige vers Google OAuth. |
| `/api/auth/social/youtube` | DELETE | Session | Déconnecte la chaîne et supprime les jetons. |
| `/api/auth/social/youtube/callback` | GET | Session + `state` | Échange le code, chiffre et stocke les jetons. |
| `/api/agent` | GET / PATCH | Session | Lit / met à jour les réglages. |
| `/api/agent/toggle` | POST | Session | Active ou met en pause l'agent (`{ "active": true\|false }`). |
| `/api/generate` | POST | Session | Vérifie agent, YouTube, configuration et quota, génère le script, crée la tâche et déclenche le workflow. |
| `/api/jobs/[id]/approve` | POST | Session | Approuve une tâche `awaiting_approval` et déclenche la publication. |
| `/api/jobs/[id]/reject` | POST | Session | Rejette une tâche `awaiting_approval`. |
| `/api/jobs/[id]/retry` | POST | Session | Relance une tâche `failed` (mêmes métadonnées, sans nouveau quota). |
| `/api/cron` | GET / POST | `Authorization: Bearer <CRON_SECRET>` | Planificateur des créneaux. |
| `/api/automation/youtube?jobId=…` | GET | Bearer `CRON_SECRET` | Données de la tâche pour le workflow. |
| `/api/automation/youtube/token` | POST | Bearer `CRON_SECRET` | Jeton YouTube valide (rafraîchi si besoin). |
| `/api/automation/youtube/callback` | POST | Bearer `CRON_SECRET` | Reçoit `generating`, `awaiting_approval`, `uploading`, `published`, `failed`. |

---

## 13. Sécurité

- **Compte unique** : `/setup` ne fonctionne que si aucun utilisateur n'existe ; deux requêtes simultanées sont bloquées par une transaction d'écriture. Pas d'inscription publique.
- **Mots de passe** : hachage `scrypt` (N=16384, r=8, p=1, sel aléatoire 16 octets).
- **Sessions** : cookie `autocm_session` `HttpOnly`, `SameSite=Lax`, `Secure` en HTTPS, signé HMAC-SHA256, 7 jours.
- **Rate limiting** : 8 échecs de connexion maximum par couple IP + e-mail sur 15 minutes.
- **Jetons YouTube** : chiffrés AES-256-GCM avec une clé dérivée de `AUTH_SECRET`, AAD fixe, jamais renvoyés au navigateur. En cas de changement de `AUTH_SECRET`, les jetons deviennent illisibles : reconnectez la chaîne et reconnectez-vous.
- **OAuth** : `state` aléatoire à usage unique stocké dans Turso (10 minutes), vérifié avec la session avant l'échange du code.
- **Actions sensibles** : contrôle de l'en-tête `Origin`/`Referer` sur les requêtes mutantes, comparaison à temps constant pour `CRON_SECRET`.
- **Secrets** : aucune valeur de variable n'est rendue côté client ; le tableau de bord n'affiche que nom, état et explication fixe.
- **Workflow** : ne reçoit que `jobId` et `action` ; les erreurs du script sont expurgées (aucune clé, aucun jeton, aucune URL signée).

---

## 14. Limites gratuites et dépannage

### Limites à connaître

- **Quota YouTube Data API v3** : 10 000 unités par jour et par projet Google Cloud. Un envoi de vidéo coûte 1 600 unités, soit environ **6 envois par jour** au maximum. Le quota du planificateur AutoCM (1 à 5) doit rester compatible.
- **Limites de chaîne** : les nouvelles chaînes ou comptes non vérifiés peuvent avoir des limites d'envoi quotidiennes imposées par YouTube.
- **OAuth en mode Test** : jeton de rafraîchissement valable 7 jours. Passez l'application en Production ou reconnectez la chaîne.
- **Artefacts GitHub** : la vidéo en attente de validation est supprimée au bout de 30 jours.
- **Vercel Hobby** : les fonctions serverless ont une durée d'exécution limitée (la génération Gemini et le cron restent sous la limite configurée de 60 s). Le rendu vidéo, lui, s'exécute dans GitHub Actions (limite 45 minutes dans le workflow).
- **Turso** : le schéma est créé automatiquement ; sur une base vide, la toute première requête peut être un peu plus lente.
- **Pixabay** : si une requête ne renvoie rien, le script réessaie avec des requêtes génériques (`abstract background`, `technology`, `business`) avant d'échouer.

### Erreurs fréquentes

| Message / symptôme | Cause probable | Solution |
| --- | --- | --- |
| « Configuration serveur incomplète : … » | Variable absente ou invalide sur Vercel | Corrigez les variables listées (valeurs jamais affichées), puis redéployez. |
| `AUTH_SECRET est manquant ou contient moins de 32 caractères.` | Secret trop court | `openssl rand -base64 48`, puis reconnectez-vous et reconnectez YouTube. |
| « Aucune chaîne YouTube n'est connectée… » | OAuth non fait | Mes comptes → Connecter ma chaîne YouTube. |
| « Reconnectez votre chaîne YouTube… » / `invalid_grant` | Jeton révoqué, expiré (mode Test 7 jours) ou `AUTH_SECRET` changé | Mes comptes → Reconnecter la chaîne. |
| Écran Google `redirect_uri_mismatch` | URI absente ou différente dans Google Cloud Console | Copiez l'URI exacte affichée dans Mes comptes, sans slash final, puis attendez quelques minutes. |
| Callback OAuth `?youtube=error&reason=state` | State expiré (> 10 min) ou session changée | Relancez la connexion. |
| « Le déclenchement du workflow GitHub Actions a échoué » (404) | Dépôt, branche ou nom de workflow incorrect | Vérifiez `GITHUB_OWNER`, `GITHUB_REPO`, la branche `main` et la présence de `.github/workflows/youtube-pipeline.yml`. |
| Échec 401/403 au déclenchement GitHub | `GITHUB_ACTIONS_TOKEN` sans droit Actions | Fine-grained PAT : Actions Read and write + Contents Read. |
| `/api/cron` répond 401 | En-tête cron-job.org absent ou `CRON_SECRET` différent | Alignez l'en-tête `Authorization: Bearer …` sur Vercel et GitHub Actions. |
| `/api/cron` répond 503 | `CRON_SECRET` absent sur Vercel | Ajoutez-le et redéployez. |
| Tâche en échec « Le secret GitHub Actions PIXABAY_API_KEY est manquant. » | Secret absent du dépôt GitHub | Ajoutez `PIXABAY_API_KEY` dans Actions → Secrets. |
| Tâche en échec « APP_URL est manquant ou invalide… » | Secret/Variable `APP_URL` absent de GitHub | Ajoutez `APP_URL` (secret ou variable) dans Actions. |
| Tâche en échec « Synthèse vocale impossible… » | edge-tts et gTTS injoignables depuis le runner | Relancez la tâche (bouton Relancer le rendu) ; vérifiez les journaux du run. |
| Tâche en échec « Aucun clip trouvé sur Pixabay… » | Clé Pixabay invalide ou quota atteint | Vérifiez `PIXABAY_API_KEY`, puis relancez. |
| Tâche en échec « FFmpeg a échoué… » | Erreur de montage | Le détail FFmpeg est affiché dans la tâche ; relancez le rendu. |
| Tâche en échec `quotaExceeded` / `uploadLimitExceeded` | Quota YouTube Data API ou limite de chaîne atteint | Attendez le renouvellement du quota (minuit Pacifique) ou réduisez `videosPerDay`. |
| « La vidéo en attente de validation a expiré… » | Artefact de plus de 30 jours | Rejetez la tâche et relancez une génération. |
| Tâche bloquée en « En file » | Workflow non déclenché ou retard GitHub Actions | Vérifiez l'onglet Actions du dépôt ; si nécessaire, la tâche passe en échec et peut être relancée. |

---

## 15. Vérification avant mise en production

```bash
npm run typecheck
npm run build
python -m py_compile scripts/render_video.py
```

Checklist manuelle (services externes réels) :

- [ ] Les 12 variables sont vertes sur le tableau de bord.
- [ ] `/setup` crée le compte, `/login` fonctionne, la déconnexion aussi.
- [ ] Google Cloud Console contient l'URI exacte `${NEXT_PUBLIC_APP_URL}/api/auth/social/youtube/callback` et YouTube Data API v3 est activée.
- [ ] **Mes comptes** affiche la chaîne connectée (ou « Reconnexion requise » avec le détail).
- [ ] **Générer maintenant** crée une tâche et déclenche un run GitHub Actions visible dans l'onglet **Actions**.
- [ ] En mode validation : la tâche passe en « À valider », l'aperçu est possible, **Approuver et publier** dépose la vidéo sur YouTube, **Rejeter** la refuse.
- [ ] En mode automatique : la vidéo apparaît sur YouTube et la tâche passe en « Publiée » avec son lien.
- [ ] cron-job.org appelle `/api/cron` toutes les 15 minutes (réponse 200 avec `processedAt`).
- [ ] Un échec volontaire (ex. mauvaise clé Pixabay) affiche le message exact dans la file d'attente.
