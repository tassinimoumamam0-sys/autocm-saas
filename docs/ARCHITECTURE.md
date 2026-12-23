# AutoCM Multi-Réseaux — Livrable C : architecture des 9 agents et flux

## 1. Vue d'ensemble

```text
cron-job.org (15 min)  ──►  /api/cron  ──►  processCron()
« Générer maintenant » ──►  /api/generate
                                   │
                                   ▼
                        ┌──────────────────────────┐
                        │ ORCHESTRATEUR (pipeline) │
                        │ src/lib/pipeline.ts      │
                        └────────────┬─────────────┘
                                     ▼
 1. Researcher (Veille & Viralité)      RSS Google News / flux libres → sujets tendance
                                     ▼
 2. Scriptwriter (Rétention)            Gemini JSON strict : hook 0-3 s, segments, CTA,
                                        prompts visuels, durée cible exacte (mots calibrés)
                                     ▼
 3. Visual Director (Images IA)         Character Sheet Nova (bleu) + prompts 9:16 / 16:9
                                     ▼
 4. Thumbnail Designer                  Texte court + prompt miniature forte concurrence
                                     ▼
 5. Image Post Creator                  N images/carrousel (1, 3, 5, 10) + style utilisateur
                                     ▼
 6. Voiceover Planner                   Voix neuronale expressive edge-tts + replis gTTS
                                     ▼
 7. Editor Planner                      Plan de montage : Ken Burns/zoom, transitions, ASS
                                     ▼
 8. Publisher (SEO & Distribution)      Titre/description/tags + YouTube/TikTok/Facebook
                                     ▼
 9. QA & Policy Guard  ── verdict ──►  pass  : tâche `queued` → workflow GitHub Actions
                                     ├─ draft : tâche `queued` (validation humaine imposée)
                                     └─ block : tâche `blocked` (aucun rendu) OU
                                                boucle de régénération (2 essais) puis blocage
```

## 2. Boucle de rejet QA

```text
                  ┌──────────────────────────────────────────────────────┐
                  │  9. QA & Policy Guard — runQualityChecks()           │
                  │  durée / synchro A-V / sous-titres / miniature /     │
                  │  contraste / contenu dupliqué / marques / hashtags / │
                  │  règles anti-strike YouTube-TikTok-Meta              │
                  └───────────────┬──────────────────┬───────────────────┘
                       blocking   │                  │  pass / warning
                                  ▼                  ▼
             tentative < 2 ? régénérer        enregistrer la tâche
             (nouveau sujet + prompt)          `queued` → workflow
                                  │ non
                                  ▼
                        tâche `blocked` + message
                        (aucun envoi, aucun quota workflow)
                                  │
             QA technique dans le workflow (durée finale, A/V, miniature)
                                  │ échec
                                  ▼
                        callback `blocked` → statut `blocked`
```

## 3. Modules

| # | Agent | Fichier | Responsabilité | Test |
| --- | --- | --- | --- | --- |
| 1 | Veille & Viralité | `src/lib/agents/researcher.ts` | Flux RSS gratuits, extraction de sujets | `researcher.test.ts` |
| 2 | Scénariste Rétention | `src/lib/agents/scriptwriter.ts` | Prompt Gemini, sanitisation, calibrage durée, timings exacts | `scriptwriter.test.ts` |
| 3 | Directeur Artistique | `src/lib/agents/visual-director.ts` | Character Sheet Nova, prompts, URLs Pollinations/HF, téléchargement | `visual-director.test.ts` |
| 4 | Miniature | `src/lib/agents/thumbnail.ts` | Texte court, prompt, contraste lisible | `thumbnail.test.ts` |
| 5 | Posts Images | `src/lib/agents/image-post.ts` | N images (1/3/5/10), style utilisateur | `image-post.test.ts` |
| 6 | Voix-Off | `src/lib/agents/voiceover.ts` | Voix neuronales expressives, replis | `voiceover.test.ts` |
| 7 | Montage | `src/lib/agents/editor.ts` | Plan Ken Burns/zoom, transitions, sous-titres | `editor.test.ts` |
| 8 | SEO & Distribution | `src/lib/agents/publisher.ts` | Paquets YouTube/TikTok/Facebook, hashtags, planification | `publisher.test.ts` |
| 9 | QA & Conformité | `src/lib/agents/qa.ts` | Verdict pass/draft/block, score, issues | `qa.test.ts` |
| — | Orchestrateur | `src/lib/pipeline.ts` | Chaîne 1→9 + boucle de rejet | — |
| — | LLM bas niveau | `src/lib/gemini.ts` | Appel JSON strict + retries | — |
| — | Moteur de rendu | `scripts/render_video.py` | Images IA, TTS, FFmpeg, miniature, posts, QA technique, publication | `python -m py_compile` |

## 4. Flux de données

1. **Paramètres utilisateur** (`agent_settings`) : durée exacte (`target_duration_sec`), nombre d'images (`image_count`), plateformes (`platforms`), mode brouillon/validation (`mode`), simulation (`dry_run`), personnage (`character_name`, `character_color`).
2. **Génération** : `generateContentPackage()` exécute les agents 1→9, stocke le paquet dans `jobs.content_json` (segments minutés, prompts visuels, miniature, posts, tendance) et le rapport QA dans `jobs.qa_json`.
3. **Rendu** : le workflow lit la tâche via `GET /api/automation/youtube?jobId=…` (données + content + qa), génère images/TTS/miniature/posts, monte la vidéo, vérifie la durée cible, puis :
   - `auto` + `dry_run=false` : publie (YouTube + cross-post) ;
   - `approval` ou `dry_run` : archive `autocm-<jobId>` (final.mp4, thumbnail.jpg, posts/, package.json) et passe en `awaiting_approval`.
4. **Callbacks** : `generating`, `uploading`, `awaiting_approval`, `published`, `failed`, `blocked`.

## 5. Planification

- `preferred_times` + `timezone` + `videos_per_day` : créneaux dus dans une fenêtre de 55 min.
- Clé unique `(user_id, schedule_key)` = anti-doublon.
- File d'attente : `queued` → `generating` → `awaiting_approval` → `uploading` → `published` (ou `failed` / `rejected` / `blocked`).
- Dry-run : aucun envoi réel, la vidéo reste disponible en artefact 30 jours.
