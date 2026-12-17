#!/usr/bin/env python3
"""AutoCM — moteur de rendu et de publication YouTube.

Trois modes, appelés par .github/workflows/youtube-pipeline.yml :

  python scripts/render_video.py run
      Rend la vidéo (voix off, clips Pixabay, sous-titres, FFmpeg). En mode
      « auto », envoie aussi la vidéo sur YouTube. En mode « approval », laisse
      l'artefact être archivé puis attend l'étape finalize-approval.

  python scripts/render_video.py finalize-approval
      Marque la tâche `awaiting_approval` avec l'identifiant du run de rendu.

  python scripts/render_video.py report-failure
      Signale l'échec exact à AutoCM (ou renvoie le statut `published` si la
      vidéo a déjà été déposée sur YouTube).

Le script ne journalise jamais CRON_SECRET, PIXABAY_API_KEY ni aucun jeton.
"""

from __future__ import annotations

import asyncio
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import requests

GITHUB_API = "https://api.github.com"
PIXABAY_API = "https://pixabay.com/api/videos/"
YOUTUBE_UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos"
USER_AGENT = "AutoCM-Pipeline/1.0"

FALLBACK_PIXABAY_QUERIES = ["abstract background", "technology", "business"]
MAX_CLIPS = 10
MAX_CLIP_BYTES = 160 * 1024 * 1024
MAX_AUDIO_SECONDS = 600.0
PREFERRED_VOICES = {
    "fr": "fr-FR-DeniseNeural",
    "en": "en-US-JennyNeural",
}
VIDEO_PRESETS = {
    "vertical": {
        "width": 1080,
        "height": 1920,
        "font_size": 64,
        "outline": 5,
        "shadow": 2,
        "margin_h": 68,
        "margin_v": 340,
        "max_chars": 26,
    },
    "horizontal": {
        "width": 1920,
        "height": 1080,
        "font_size": 56,
        "outline": 4,
        "shadow": 2,
        "margin_h": 120,
        "margin_v": 84,
        "max_chars": 46,
    },
}


class PipelineError(Exception):
    """Erreur lisible par l'utilisateur, sans secret."""


class PublishedCallbackError(PipelineError):
    """La vidéo est publiée sur YouTube mais le rappel final a échoué."""


@dataclass
class Settings:
    app_url: str
    cron_secret: str
    pixabay_key: str
    job_id: str
    action: str
    work_dir: Path
    github_token: str
    github_repository: str
    github_run_id: str
    privacy_status: str


def log(message: str) -> None:
    print(f"[AutoCM] {message}", flush=True)


def tail_text(text: str, limit: int = 1500) -> str:
    cleaned = (text or "").strip()
    if len(cleaned) <= limit:
        return cleaned
    return "…" + cleaned[-limit:]


def format_exception_message(exc: BaseException) -> str:
    text = str(exc).strip()
    if isinstance(exc, PipelineError):
        return text or "Erreur du pipeline de rendu."
    if text:
        return f"Erreur inattendue ({type(exc).__name__}) : {text}"
    return f"Erreur inattendue ({type(exc).__name__})."


def normalize_privacy(value: str | None) -> str:
    cleaned = (value or "").strip().lower()
    return cleaned if cleaned in ("public", "unlisted", "private") else "public"


def load_settings(need_pixabay: bool) -> Settings:
    app_url = os.environ.get("APP_URL", "").strip().rstrip("/")
    if not app_url.startswith(("https://", "http://")):
        raise PipelineError(
            "APP_URL est manquant ou invalide. Définissez la variable GitHub Actions "
            "APP_URL (ex. https://votre-app.vercel.app)."
        )
    cron_secret = os.environ.get("CRON_SECRET", "").strip()
    if not cron_secret:
        raise PipelineError("Le secret GitHub Actions CRON_SECRET est manquant.")
    job_id = os.environ.get("JOB_ID", "").strip()
    if not job_id or len(job_id) > 128:
        raise PipelineError("L'identifiant de tâche JOB_ID est manquant ou invalide.")

    action = (os.environ.get("ACTION", "generate").strip().lower() or "generate")
    if action not in ("generate", "approve"):
        raise PipelineError("ACTION doit valoir « generate » ou « approve ».")

    pixabay_key = os.environ.get("PIXABAY_API_KEY", "").strip()
    if need_pixabay and not pixabay_key:
        raise PipelineError("Le secret GitHub Actions PIXABAY_API_KEY est manquant.")

    raw_work_dir = os.environ.get("WORK_DIR", "").strip()
    work_dir = Path(raw_work_dir) if raw_work_dir else Path.cwd() / "autocm-work"

    return Settings(
        app_url=app_url,
        cron_secret=cron_secret,
        pixabay_key=pixabay_key,
        job_id=job_id,
        action=action,
        work_dir=work_dir,
        github_token=os.environ.get("GITHUB_TOKEN", "").strip(),
        github_repository=os.environ.get("GITHUB_REPOSITORY", "").strip(),
        github_run_id=os.environ.get("GITHUB_RUN_ID", "").strip(),
        privacy_status=normalize_privacy(os.environ.get("YOUTUBE_PRIVACY_STATUS")),
    )


# --------------------------------------------------------------------------- #
# API AutoCM                                                                  #
# --------------------------------------------------------------------------- #

def app_headers(cfg: Settings) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {cfg.cron_secret}",
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
    }


def json_error_detail(response: requests.Response, limit: int = 500) -> str:
    try:
        data = response.json()
    except ValueError:
        return tail_text(response.text, limit)
    if isinstance(data, dict):
        error = data.get("error")
        if isinstance(error, str):
            return error[:limit]
        if isinstance(error, dict):
            parts: list[str] = []
            message = error.get("message")
            if isinstance(message, str) and message.strip():
                parts.append(message.strip())
            errors = error.get("errors")
            if isinstance(errors, list):
                for item in errors[:2]:
                    if isinstance(item, dict) and isinstance(item.get("reason"), str):
                        parts.append(f"[{item['reason']}]")
            if parts:
                return " ".join(parts)[:limit]
        for key in ("detail", "message"):
            value = data.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()[:limit]
    return ""


def http_error(prefix: str, response: requests.Response) -> str:
    detail = json_error_detail(response)
    if detail:
        return f"{prefix} (HTTP {response.status_code}) : {detail}"
    return f"{prefix} (HTTP {response.status_code})."


def app_get_job(cfg: Settings) -> dict[str, Any]:
    last_error = "API AutoCM injoignable."
    for attempt in range(3):
        try:
            response = requests.get(
                f"{cfg.app_url}/api/automation/youtube",
                headers=app_headers(cfg),
                params={"jobId": cfg.job_id},
                timeout=(10, 45),
            )
        except requests.RequestException as exc:
            last_error = f"API AutoCM injoignable ({type(exc).__name__})."
            if attempt < 2:
                time.sleep(2 * (attempt + 1))
                continue
            break
        if response.status_code == 200:
            try:
                data = response.json()
            except ValueError as exc:
                raise PipelineError("L'API AutoCM a renvoyé une réponse illisible.") from exc
            job = data.get("job") if isinstance(data, dict) else None
            if not isinstance(job, dict):
                raise PipelineError("L'API AutoCM n'a pas renvoyé la tâche demandée.")
            return job
        last_error = http_error("Lecture de la tâche impossible", response)
        if response.status_code in (429, 500, 502, 503, 504) and attempt < 2:
            time.sleep(2 * (attempt + 1))
            continue
        break
    raise PipelineError(last_error)


def post_callback(cfg: Settings, status: str, **fields: Any) -> bool:
    payload: dict[str, Any] = {"jobId": cfg.job_id, "status": status}
    if cfg.github_run_id:
        payload["workflowRunId"] = cfg.github_run_id
    payload.update({key: value for key, value in fields.items() if value is not None})

    last_error = "rappel non délivré"
    for attempt in range(5):
        try:
            response = requests.post(
                f"{cfg.app_url}/api/automation/youtube/callback",
                headers={**app_headers(cfg), "Content-Type": "application/json"},
                json=payload,
                timeout=(10, 30),
            )
        except requests.RequestException as exc:
            last_error = f"API AutoCM injoignable ({type(exc).__name__})"
            if attempt < 4:
                time.sleep(2 * (attempt + 1))
                continue
            break
        if 200 <= response.status_code < 300:
            return True
        last_error = http_error(f"Rappel « {status} » refusé", response)
        if response.status_code in (429, 500, 502, 503, 504) and attempt < 4:
            time.sleep(2 * (attempt + 1))
            continue
        break
    log(f"AVERTISSEMENT : statut « {status} » non enregistré — {last_error}")
    return False


def require_callback(cfg: Settings, status: str, **fields: Any) -> None:
    if not post_callback(cfg, status, **fields):
        raise PipelineError(
            f"Impossible d'enregistrer le statut « {status} » auprès d'AutoCM. "
            "Vérifiez APP_URL et CRON_SECRET dans les secrets GitHub Actions."
        )


def get_access_token(cfg: Settings) -> str:
    last_error = "API AutoCM injoignable."
    for attempt in range(3):
        try:
            response = requests.post(
                f"{cfg.app_url}/api/automation/youtube/token",
                headers={**app_headers(cfg), "Content-Type": "application/json"},
                json={"jobId": cfg.job_id},
                timeout=(10, 45),
            )
        except requests.RequestException as exc:
            last_error = f"API AutoCM injoignable ({type(exc).__name__})."
            if attempt < 2:
                time.sleep(2 * (attempt + 1))
                continue
            break
        if response.status_code == 200:
            try:
                data = response.json()
            except ValueError as exc:
                raise PipelineError("L'API AutoCM a renvoyé un jeton illisible.") from exc
            token = data.get("accessToken") if isinstance(data, dict) else None
            if isinstance(token, str) and token:
                return token
            raise PipelineError("L'API AutoCM n'a pas renvoyé de jeton YouTube.")
        last_error = http_error("Jeton YouTube indisponible", response)
        if response.status_code in (429, 500, 502, 503, 504) and attempt < 2:
            time.sleep(2 * (attempt + 1))
            continue
        break
    raise PipelineError(last_error)


def write_github_output(key: str, value: str) -> None:
    output_path = os.environ.get("GITHUB_OUTPUT", "").strip()
    if not output_path:
        return
    with open(output_path, "a", encoding="utf-8") as handle:
        handle.write(f"{key}={value}\n")


# --------------------------------------------------------------------------- #
# FFmpeg / FFprobe                                                            #
# --------------------------------------------------------------------------- #

def run_ffprobe(path: Path) -> dict[str, Any]:
    try:
        process = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                str(path),
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=90,
        )
    except FileNotFoundError as exc:
        raise PipelineError("ffprobe est introuvable. FFmpeg doit être installé sur le runner.") from exc
    except subprocess.TimeoutExpired as exc:
        raise PipelineError(f"ffprobe a dépassé le temps limite pour {path.name}.") from exc
    if process.returncode != 0:
        raise PipelineError(
            f"ffprobe n'a pas pu lire {path.name} : {tail_text(process.stderr, 600)}"
        )
    try:
        data = json.loads(process.stdout or "{}")
    except ValueError as exc:
        raise PipelineError(f"ffprobe a renvoyé une réponse illisible pour {path.name}.") from exc
    if not isinstance(data, dict):
        raise PipelineError(f"ffprobe a renvoyé une réponse invalide pour {path.name}.")
    return data


def parse_float(value: Any) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return 0.0
    if not math.isfinite(number) or number < 0:
        return 0.0
    return number


def media_duration(probe: dict[str, Any]) -> float:
    fmt = probe.get("format") if isinstance(probe.get("format"), dict) else {}
    duration = parse_float(fmt.get("duration"))
    if duration > 0:
        return duration
    best = 0.0
    streams = probe.get("streams") if isinstance(probe.get("streams"), list) else []
    for stream in streams:
        if isinstance(stream, dict):
            best = max(best, parse_float(stream.get("duration")))
    return best


def stream_types(probe: dict[str, Any]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    videos: list[dict[str, Any]] = []
    audios: list[dict[str, Any]] = []
    streams = probe.get("streams") if isinstance(probe.get("streams"), list) else []
    for stream in streams:
        if not isinstance(stream, dict):
            continue
        if stream.get("codec_type") == "video":
            videos.append(stream)
        elif stream.get("codec_type") == "audio":
            audios.append(stream)
    return videos, audios


def probe_duration(path: Path) -> float:
    duration = media_duration(run_ffprobe(path))
    if duration <= 0:
        raise PipelineError(f"Durée illisible pour {path.name}.")
    return duration


# --------------------------------------------------------------------------- #
# Voix off                                                                    #
# --------------------------------------------------------------------------- #

async def _edge_tts_save(text: str, voice: str, destination: Path) -> None:
    import edge_tts

    communicate = edge_tts.Communicate(text, voice, rate="+0%")
    await communicate.save(str(destination))


def synthesize_voiceover(job: dict[str, Any], work_dir: Path) -> tuple[Path, float]:
    script = " ".join(str(job.get("voiceover_script") or "").split())
    if not script:
        raise PipelineError("Le script de voix off est vide.")

    audio_path = work_dir / "voiceover.mp3"
    audio_path.unlink(missing_ok=True)
    language = str(job.get("language") or "fr").lower()
    voice = str(job.get("voice") or PREFERRED_VOICES.get(language, PREFERRED_VOICES["fr"]))

    edge_error = ""
    try:
        asyncio.run(_edge_tts_save(script, voice, audio_path))
        if not audio_path.exists() or audio_path.stat().st_size < 1024:
            raise RuntimeError("fichier audio vide")
        duration = probe_duration(audio_path)
        if duration < 1.0:
            raise RuntimeError("audio trop court")
        log(f"Voix off générée avec edge-tts ({voice}) : {duration:.1f} s.")
        return audio_path, duration
    except Exception as exc:  # noqa: BLE001 - on bascule sur gTTS
        edge_error = f"{type(exc).__name__}: {str(exc)[:180]}"
        log(f"edge-tts indisponible ({type(exc).__name__}) : repli sur gTTS.")
        try:
            audio_path.unlink(missing_ok=True)
        except OSError:
            pass

    try:
        from gtts import gTTS

        gtts_language = language if language in ("fr", "en") else "fr"
        tts = gTTS(text=script, lang=gtts_language, slow=False)
        tts.save(str(audio_path))
        if not audio_path.exists() or audio_path.stat().st_size < 1024:
            raise RuntimeError("fichier audio vide")
        duration = probe_duration(audio_path)
        if duration < 1.0:
            raise RuntimeError("audio trop court")
        log(f"Voix off générée avec gTTS ({gtts_language}) : {duration:.1f} s.")
        return audio_path, duration
    except Exception as exc:  # noqa: BLE001
        raise PipelineError(
            "Synthèse vocale impossible. "
            f"edge-tts : {edge_error or 'échec inconnu'}. "
            f"gTTS : {type(exc).__name__}: {str(exc)[:240]}"
        ) from exc


# --------------------------------------------------------------------------- #
# Clips Pixabay                                                               #
# --------------------------------------------------------------------------- #

def pick_best_video(hit: dict[str, Any], fmt: str) -> dict[str, Any] | None:
    videos = hit.get("videos")
    if not isinstance(videos, dict):
        return None
    best: dict[str, Any] | None = None
    best_score: tuple[int, int, int] | None = None
    for item in videos.values():
        if not isinstance(item, dict):
            continue
        url = item.get("url")
        if not isinstance(url, str) or not url.startswith("https://"):
            continue
        width = int(parse_float(item.get("width")))
        height = int(parse_float(item.get("height")))
        if width <= 0 or height <= 0:
            continue
        portrait = height > width
        landscape = width > height
        orientation = 1 if (
            (fmt == "vertical" and portrait) or (fmt == "horizontal" and landscape)
        ) else 0
        score = (orientation, min(width, height), width * height)
        if best_score is None or score > best_score:
            best_score = score
            best = {"url": url, "width": width, "height": height}
    return best


def search_pixabay(
    cfg: Settings, queries: list[str], fmt: str
) -> tuple[list[dict[str, Any]], list[str]]:
    per_query: list[list[dict[str, Any]]] = []
    seen: set[Any] = set()
    errors: list[str] = []

    for query in queries:
        try:
            response = requests.get(
                PIXABAY_API,
                params={
                    "key": cfg.pixabay_key,
                    "q": query,
                    "video_type": "all",
                    "safesearch": "true",
                    "per_page": "15",
                },
                headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
                timeout=(10, 30),
            )
        except requests.RequestException as exc:
            errors.append(f"« {query} » : réseau indisponible ({type(exc).__name__})")
            continue

        if response.status_code in (401, 403):
            raise PipelineError(http_error("Pixabay a refusé la clé API", response))
        if response.status_code != 200:
            errors.append(http_error(f"Pixabay « {query} »", response))
            continue
        try:
            data = response.json()
        except ValueError:
            errors.append(f"Pixabay « {query} » : réponse illisible")
            continue
        hits = data.get("hits") if isinstance(data, dict) else None
        if not isinstance(hits, list):
            continue
        local: list[dict[str, Any]] = []
        for hit in hits:
            if not isinstance(hit, dict):
                continue
            hit_id = hit.get("id")
            if hit_id is None or hit_id in seen:
                continue
            best = pick_best_video(hit, fmt)
            if not best:
                continue
            seen.add(hit_id)
            local.append(
                {
                    "id": hit_id,
                    "url": best["url"],
                    "width": best["width"],
                    "height": best["height"],
                    "duration": parse_float(hit.get("duration")),
                    "query": query,
                }
            )
        per_query.append(local)

    # Entrelace les résultats des requêtes pour varier les visuels.
    candidates: list[dict[str, Any]] = []
    deepest = max((len(items) for items in per_query), default=0)
    for index in range(deepest):
        for items in per_query:
            if index < len(items):
                candidates.append(items[index])
    return candidates, errors


def download_file(url: str, destination: Path, max_bytes: int = MAX_CLIP_BYTES) -> None:
    try:
        with requests.get(
            url,
            stream=True,
            timeout=(15, 120),
            headers={"User-Agent": USER_AGENT},
        ) as response:
            if response.status_code != 200:
                raise PipelineError(
                    f"Téléchargement d'un clip Pixabay impossible (HTTP {response.status_code})."
                )
            total = 0
            with destination.open("wb") as handle:
                for chunk in response.iter_content(chunk_size=262144):
                    if not chunk:
                        continue
                    total += len(chunk)
                    if total > max_bytes:
                        raise PipelineError("Clip Pixabay trop volumineux (limite 160 Mo).")
                    handle.write(chunk)
            if total == 0:
                raise PipelineError("Clip Pixabay vide.")
    except requests.RequestException as exc:
        destination.unlink(missing_ok=True)
        raise PipelineError(
            f"Téléchargement d'un clip Pixabay impossible ({type(exc).__name__})."
        ) from exc
    except Exception:
        destination.unlink(missing_ok=True)
        raise


def collect_clips(
    cfg: Settings,
    job: dict[str, Any],
    fmt: str,
    work_dir: Path,
    audio_duration: float,
) -> list[dict[str, Any]]:
    raw_queries = job.get("pixabay_search_queries")
    queries: list[str] = []
    if isinstance(raw_queries, list):
        for query in raw_queries:
            if isinstance(query, str) and query.strip() and query.strip() not in queries:
                queries.append(query.strip()[:80])
    queries = queries[:6] or ["technology"]

    candidates, errors = search_pixabay(cfg, queries, fmt)
    if not candidates:
        log("Pixabay : aucun résultat avec les requêtes du script, essai de requêtes de secours.")
        fallback, fallback_errors = search_pixabay(cfg, FALLBACK_PIXABAY_QUERIES, fmt)
        candidates = fallback
        errors.extend(fallback_errors)

    if not candidates:
        detail = " | ".join(errors[-3:]) if errors else "aucun résultat retourné"
        raise PipelineError(f"Aucun clip trouvé sur Pixabay ({detail}).")

    log(
        f"Pixabay : {len(candidates)} clips candidats pour "
        f"{len(queries)} requête(s) ; téléchargement jusqu'à {MAX_CLIPS} clips."
    )

    clips_dir = work_dir / "clips"
    clips_dir.mkdir(parents=True, exist_ok=True)
    clips: list[dict[str, Any]] = []
    total = 0.0
    download_errors: list[str] = []

    for candidate in candidates:
        if len(clips) >= MAX_CLIPS or total >= audio_duration + 0.25:
            break
        destination = clips_dir / f"clip_{len(clips):02d}.mp4"
        try:
            download_file(candidate["url"], destination)
            probe = run_ffprobe(destination)
            videos, _ = stream_types(probe)
            duration = media_duration(probe)
            if not videos or duration < 0.6:
                raise PipelineError("Clip Pixabay inexploitable (vidéo absente ou trop courte).")
        except PipelineError as exc:
            download_errors.append(str(exc))
            destination.unlink(missing_ok=True)
            continue
        clips.append({"path": destination, "duration": duration})
        total += duration

    if not clips:
        detail = " | ".join((errors + download_errors)[-3:]) or "aucun clip téléchargeable"
        raise PipelineError(f"Aucun clip Pixabay n'a pu être téléchargé ({detail}).")

    log(f"{len(clips)} clip(s) téléchargé(s), soit {total:.1f} s de matière visuelle.")
    return clips


# --------------------------------------------------------------------------- #
# Sous-titres ASS                                                             #
# --------------------------------------------------------------------------- #

def ass_time(seconds: float) -> str:
    centis = int(round(max(0.0, seconds) * 100))
    hours, centis = divmod(centis, 360000)
    minutes, centis = divmod(centis, 6000)
    secs, centis = divmod(centis, 100)
    return f"{hours}:{minutes:02d}:{secs:02d}.{centis:02d}"


def ass_escape(text: str) -> str:
    return text.replace("\\", "").replace("{", "(").replace("}", ")")


def split_caption_chunks(text: str, max_chars: int, max_lines: int = 2) -> list[str]:
    words = re.sub(r"\s+", " ", text).strip().split(" ")
    lines: list[str] = []
    current: list[str] = []
    for word in words:
        if not word:
            continue
        candidate = " ".join(current + [word])
        if current and len(candidate) > max_chars:
            lines.append(" ".join(current))
            current = [word]
        else:
            current.append(word)
    if current:
        lines.append(" ".join(current))

    chunks: list[str] = []
    for index in range(0, len(lines), max_lines):
        group = lines[index : index + max_lines]
        # Évite une dernière ligne orpheline trop courte.
        if len(group) == 1 and len(group[0]) < max_chars // 3 and index > 0:
            previous = chunks[-1].split("\n")
            if len(previous) < max_lines:
                chunks[-1] = "\n".join(previous + group)
                continue
        chunks.append("\n".join(group))
    return chunks


def build_subtitles(job: dict[str, Any], duration: float, fmt: str, destination: Path) -> Path:
    preset = VIDEO_PRESETS[fmt]
    script = " ".join(str(job.get("voiceover_script") or "").split())
    chunks = split_caption_chunks(script, int(preset["max_chars"]))
    if not chunks:
        raise PipelineError("Impossible de générer les sous-titres : script vide.")

    weights: list[int] = []
    for chunk in chunks:
        compact = chunk.replace("\n", " ")
        weight = sum(1 for char in compact if char.isalnum())
        weight += 3 * len(re.findall(r"[.!?;:]", compact))
        weights.append(max(1, weight))
    total_weight = sum(weights) or 1

    header = (
        "[Script Info]\n"
        "ScriptType: v4.00+\n"
        f"PlayResX: {preset['width']}\n"
        f"PlayResY: {preset['height']}\n"
        "WrapStyle: 2\n"
        "ScaledBorderAndShadow: yes\n"
        "YCbCr Matrix: TV.709\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, "
        "OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, "
        "Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, "
        "MarginV, Encoding\n"
        f"Style: Default,DejaVu Sans,{preset['font_size']},&H00FFFFFF,&H000000FF,"
        f"&H00000000,&H99000000,-1,0,0,0,100,100,0,0,1,{preset['outline']},"
        f"{preset['shadow']},2,{preset['margin_h']},{preset['margin_h']},"
        f"{preset['margin_v']},1\n\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )

    lines: list[str] = []
    cursor = 0.0
    for index, chunk in enumerate(chunks):
        chunk_duration = duration * weights[index] / total_weight
        start = cursor
        end = duration if index == len(chunks) - 1 else cursor + chunk_duration
        cursor = end
        text = ass_escape(chunk).replace("\n", "\\N")
        lines.append(
            f"Dialogue: 0,{ass_time(start)},{ass_time(end)},Default,,0,0,0,,{text}"
        )

    destination.write_text(header + "\n".join(lines) + "\n", encoding="utf-8")
    return destination


# --------------------------------------------------------------------------- #
# Rendu vidéo                                                                 #
# --------------------------------------------------------------------------- #

def ffmpeg_filter_path(path: Path) -> str:
    value = path.as_posix().replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'")
    return f"'{value}'"


def validate_rendered_video(
    path: Path, expected_duration: float, fmt: str
) -> dict[str, Any]:
    if not path.exists() or path.stat().st_size < 10_000:
        raise PipelineError("Le fichier vidéo final est absent ou vide.")
    probe = run_ffprobe(path)
    videos, audios = stream_types(probe)
    if not videos or not audios:
        raise PipelineError("La vidéo finale ne contient pas de piste vidéo et audio.")
    video = videos[0]
    audio = audios[0]
    if video.get("codec_name") != "h264":
        raise PipelineError(
            f"Codec vidéo inattendu : {video.get('codec_name') or 'inconnu'} (H.264 attendu)."
        )
    if audio.get("codec_name") != "aac":
        raise PipelineError(
            f"Codec audio inattendu : {audio.get('codec_name') or 'inconnu'} (AAC attendu)."
        )
    preset = VIDEO_PRESETS[fmt]
    width = int(parse_float(video.get("width")))
    height = int(parse_float(video.get("height")))
    if width != preset["width"] or height != preset["height"]:
        raise PipelineError(
            f"Résolution inattendue : {width}×{height} "
            f"({preset['width']}×{preset['height']} attendu)."
        )
    duration = media_duration(probe)
    if duration < max(1.0, expected_duration - 2.0) or duration > expected_duration + 2.0:
        raise PipelineError(
            f"Durée finale incohérente ({duration:.2f} s pour {expected_duration:.2f} s d'audio)."
        )
    return {
        "width": width,
        "height": height,
        "duration": duration,
        "size": path.stat().st_size,
    }


def render_video(cfg: Settings, job: dict[str, Any]) -> tuple[Path, dict[str, Any]]:
    fmt = "vertical" if str(job.get("format")) == "vertical" else "horizontal"
    preset = VIDEO_PRESETS[fmt]
    work_dir = cfg.work_dir
    clips_dir = work_dir / "clips"
    if clips_dir.exists():
        shutil.rmtree(clips_dir, ignore_errors=True)

    # 1. Voix off
    log("Étape 1/4 : synthèse de la voix off.")
    audio_path, audio_duration = synthesize_voiceover(job, work_dir)
    if audio_duration > MAX_AUDIO_SECONDS:
        raise PipelineError(
            f"La voix off dure {audio_duration:.0f} s, au-delà de la limite de 10 minutes. "
            "Réduisez la longueur du script."
        )

    # 2. Clips Pixabay
    log("Étape 2/4 : recherche et téléchargement des clips Pixabay.")
    clips = collect_clips(cfg, job, fmt, work_dir, audio_duration)

    # 3. Sous-titres
    log("Étape 3/4 : génération des sous-titres.")
    subtitles_path = build_subtitles(job, audio_duration, fmt, work_dir / "subtitles.ass")

    # 4. Montage FFmpeg
    log("Étape 4/4 : montage FFmpeg (H.264 + AAC).")
    width, height = int(preset["width"]), int(preset["height"])
    segment_count = max(1, min(MAX_CLIPS, int(math.ceil(audio_duration / 6.0))))
    segment_duration = audio_duration / segment_count

    inputs: list[str] = []
    filter_parts: list[str] = []
    for index in range(segment_count):
        clip = clips[index % len(clips)]
        reuse_round = index // len(clips)
        offset = 0.0 if reuse_round == 0 else min(clip["duration"] * 0.35, 1.25 * reuse_round)
        offset = max(0.0, min(offset, max(0.0, clip["duration"] - 0.75)))
        inputs.extend(["-stream_loop", "-1", "-i", str(clip["path"])])
        filter_parts.append(
            f"[{index}:v]trim=start={offset:.3f}:duration={segment_duration:.3f},"
            "setpts=PTS-STARTPTS,"
            f"scale={width}:{height}:force_original_aspect_ratio=increase,"
            f"crop={width}:{height},fps=30,setsar=1,format=yuv420p[v{index}]"
        )
    concat_inputs = "".join(f"[v{index}]" for index in range(segment_count))
    filter_parts.append(
        f"{concat_inputs}concat=n={segment_count}:v=1:a=0,"
        f"ass=filename={ffmpeg_filter_path(subtitles_path)}[vout]"
    )
    filter_parts.append(
        f"[{segment_count}:a]loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[aout]"
    )
    filter_complex = ";".join(filter_parts)

    final_path = work_dir / "final.mp4"
    final_path.unlink(missing_ok=True)
    command = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "warning",
        "-nostdin",
        *inputs,
        "-i",
        str(audio_path),
        "-filter_complex",
        filter_complex,
        "-map",
        "[vout]",
        "-map",
        "[aout]",
        "-t",
        f"{audio_duration:.3f}",
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "20",
        "-profile:v",
        "high",
        "-level:v",
        "4.2",
        "-pix_fmt",
        "yuv420p",
        "-r",
        "30",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-movflags",
        "+faststart",
        "-max_muxing_queue_size",
        "2048",
        str(final_path),
    ]

    try:
        process = subprocess.run(
            command,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=1800,
        )
    except FileNotFoundError as exc:
        raise PipelineError("ffmpeg est introuvable. FFmpeg doit être installé sur le runner.") from exc
    except subprocess.TimeoutExpired as exc:
        raise PipelineError("FFmpeg a dépassé le temps maximal de rendu (30 minutes).") from exc

    if process.returncode != 0:
        detail = tail_text((process.stderr or process.stdout or "").strip(), 1600)
        raise PipelineError(
            f"FFmpeg a échoué (code {process.returncode}) : {detail or 'aucun détail fourni'}"
        )

    info = validate_rendered_video(final_path, audio_duration, fmt)
    log(
        f"Vidéo rendue : {info['width']}×{info['height']}, {info['duration']:.1f} s, "
        f"{info['size'] / 1048576:.1f} Mo, {segment_count} plans."
    )
    return final_path, info


# --------------------------------------------------------------------------- #
# YouTube                                                                     #
# --------------------------------------------------------------------------- #

def youtube_error_detail(response: requests.Response) -> str:
    try:
        data = response.json()
    except ValueError:
        return tail_text(response.text, 300) or "erreur inconnue"
    if not isinstance(data, dict):
        return "erreur inconnue"
    error = data.get("error")
    if isinstance(error, dict):
        parts: list[str] = []
        message = error.get("message")
        if isinstance(message, str) and message.strip():
            parts.append(message.strip())
        errors = error.get("errors")
        if isinstance(errors, list):
            for item in errors[:3]:
                if isinstance(item, dict) and isinstance(item.get("reason"), str):
                    parts.append(f"[{item['reason']}]")
        return (" ".join(parts) or "erreur inconnue")[:500]
    if isinstance(error, str):
        return error[:500]
    return "erreur inconnue"


def upload_to_youtube(
    cfg: Settings,
    job: dict[str, Any],
    video_path: Path,
    access_token: str,
    info: dict[str, Any],
) -> tuple[str, str]:
    title = str(job.get("title") or "").strip()[:100]
    if not title:
        raise PipelineError("Titre YouTube manquant.")
    description = str(job.get("description") or "").strip()[:4900]
    raw_tags = job.get("tags")
    tags: list[str] = []
    if isinstance(raw_tags, list):
        for tag in raw_tags:
            if isinstance(tag, str) and tag.strip():
                tags.append(tag.strip()[:60])
    size = video_path.stat().st_size
    privacy = cfg.privacy_status

    body = {
        "snippet": {
            "title": title,
            "description": description,
            "tags": tags[:15],
            "categoryId": "27",
        },
        "status": {
            "privacyStatus": privacy,
            "selfDeclaredMadeForKids": False,
        },
    }
    headers = {
        "Authorization": f"Bearer {access_token}",
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": str(size),
        "X-Upload-Content-Type": "video/mp4",
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
    }

    try:
        init = requests.post(
            YOUTUBE_UPLOAD_URL,
            params={"uploadType": "resumable", "part": "snippet,status"},
            headers=headers,
            json=body,
            timeout=(15, 60),
        )
    except requests.RequestException as exc:
        raise PipelineError(
            f"Initialisation de l'envoi YouTube impossible ({type(exc).__name__})."
        ) from exc
    if init.status_code not in (200, 201):
        raise PipelineError(
            f"YouTube a refusé l'initialisation de l'envoi (HTTP {init.status_code}) : "
            f"{youtube_error_detail(init)}"
        )
    upload_url = init.headers.get("Location")
    if not upload_url:
        raise PipelineError("YouTube n'a pas renvoyé d'URL d'envoi.")

    log(f"Envoi vers YouTube : {size / 1048576:.1f} Mo, confidentialité « {privacy} »…")
    try:
        with video_path.open("rb") as handle:
            upload = requests.put(
                upload_url,
                data=handle,
                headers={
                    "Content-Type": "video/mp4",
                    "Content-Length": str(size),
                    "User-Agent": USER_AGENT,
                },
                timeout=(30, 900),
            )
    except requests.RequestException as exc:
        raise PipelineError(
            f"Envoi de la vidéo vers YouTube interrompu ({type(exc).__name__})."
        ) from exc

    if upload.status_code not in (200, 201):
        raise PipelineError(
            f"YouTube a refusé la vidéo (HTTP {upload.status_code}) : {youtube_error_detail(upload)}"
        )
    try:
        result = upload.json()
    except ValueError as exc:
        raise PipelineError("YouTube a renvoyé une réponse d'envoi illisible.") from exc
    video_id = result.get("id") if isinstance(result, dict) else None
    if not isinstance(video_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{5,40}", video_id):
        raise PipelineError("YouTube n'a pas renvoyé d'identifiant vidéo valide.")

    url = f"https://www.youtube.com/watch?v={video_id}"
    (cfg.work_dir / "published.json").write_text(
        json.dumps({"videoId": video_id, "url": url}, ensure_ascii=False),
        encoding="utf-8",
    )
    log(f"Vidéo publiée sur YouTube : {url} ({info['duration']:.1f} s)")

    if not post_callback(cfg, "published", youtubeVideoId=video_id, youtubeUrl=url):
        raise PublishedCallbackError(
            f"La vidéo {video_id} a été publiée sur YouTube ({url}) mais AutoCM n'a pas pu "
            "enregistrer le statut. Le workflow va retenter l'enregistrement."
        )
    return video_id, url


# --------------------------------------------------------------------------- #
# Artefact GitHub (mode validation)                                           #
# --------------------------------------------------------------------------- #

def download_artifact(cfg: Settings, run_id: str, destination: Path) -> None:
    if not cfg.github_token or "/" not in cfg.github_repository:
        raise PipelineError(
            "GITHUB_TOKEN et GITHUB_REPOSITORY sont requis pour récupérer la vidéo "
            "en attente de validation."
        )
    url = (
        f"{GITHUB_API}/repos/{cfg.github_repository}/actions/runs/{run_id}/artifacts"
        "?per_page=100"
    )
    headers = {
        "Authorization": f"Bearer {cfg.github_token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": USER_AGENT,
    }
    artifact_name = f"autocm-{cfg.job_id}"

    try:
        response = requests.get(url, headers=headers, timeout=(10, 45))
    except requests.RequestException as exc:
        raise PipelineError(
            f"API GitHub injoignable pour récupérer l'artefact ({type(exc).__name__})."
        ) from exc
    if response.status_code != 200:
        raise PipelineError(http_error("Lecture des artefacts GitHub impossible", response))
    try:
        data = response.json()
    except ValueError as exc:
        raise PipelineError("Réponse GitHub illisible pour les artefacts.") from exc
    artifacts = data.get("artifacts") if isinstance(data, dict) else None
    if not isinstance(artifacts, list):
        raise PipelineError("Réponse GitHub invalide pour les artefacts.")

    artifact: dict[str, Any] | None = None
    for item in artifacts:
        if isinstance(item, dict) and item.get("name") == artifact_name:
            artifact = item
            break
    if artifact is None:
        raise PipelineError(
            f"Vidéo en attente introuvable : l'artefact « {artifact_name} » du run {run_id} "
            "n'existe plus. Rejetez la tâche et relancez une génération."
        )
    if artifact.get("expired"):
        raise PipelineError(
            "La vidéo en attente de validation a expiré (artefact GitHub conservé 30 jours). "
            "Rejetez la tâche et relancez une génération."
        )
    download_url = artifact.get("archive_download_url")
    if not isinstance(download_url, str) or not download_url.startswith("https://"):
        raise PipelineError("URL de téléchargement de l'artefact GitHub invalide.")

    zip_path = cfg.work_dir / "artifact.zip"
    zip_path.unlink(missing_ok=True)
    try:
        with requests.get(
            download_url,
            headers=headers,
            stream=True,
            timeout=(15, 180),
            allow_redirects=True,
        ) as download:
            if download.status_code != 200:
                raise PipelineError(
                    http_error("Téléchargement de l'artefact GitHub impossible", download)
                )
            with zip_path.open("wb") as handle:
                for chunk in download.iter_content(chunk_size=262144):
                    if chunk:
                        handle.write(chunk)
    except requests.RequestException as exc:
        zip_path.unlink(missing_ok=True)
        raise PipelineError(
            f"Téléchargement de l'artefact GitHub interrompu ({type(exc).__name__})."
        ) from exc
    except Exception:
        zip_path.unlink(missing_ok=True)
        raise

    try:
        with zipfile.ZipFile(zip_path) as archive:
            names = [
                name
                for name in archive.namelist()
                if name.lower().endswith(".mp4") and not name.endswith("/")
            ]
            if not names:
                raise PipelineError("L'artefact GitHub ne contient aucune vidéo MP4.")
            with archive.open(names[0]) as source, destination.open("wb") as target:
                shutil.copyfileobj(source, target)
    except zipfile.BadZipFile as exc:
        raise PipelineError("L'artefact GitHub téléchargé est corrompu.") from exc
    finally:
        zip_path.unlink(missing_ok=True)

    if not destination.exists() or destination.stat().st_size < 10_000:
        raise PipelineError("La vidéo récupérée depuis GitHub est vide ou invalide.")
    log(f"Vidéo en attente récupérée depuis l'artefact du run {run_id}.")


# --------------------------------------------------------------------------- #
# Commandes                                                                   #
# --------------------------------------------------------------------------- #

def reset_workdir(work_dir: Path) -> None:
    work_dir.mkdir(parents=True, exist_ok=True)
    for name in (
        "final.mp4",
        "published.json",
        "error.txt",
        "artifact.zip",
        "voiceover.mp3",
        "subtitles.ass",
    ):
        (work_dir / name).unlink(missing_ok=True)
    shutil.rmtree(work_dir / "clips", ignore_errors=True)


def write_error(cfg: Settings, message: str) -> None:
    try:
        cfg.work_dir.mkdir(parents=True, exist_ok=True)
        (cfg.work_dir / "error.txt").write_text(message.strip()[:4000], encoding="utf-8")
    except OSError:
        pass


def required_string(job: dict[str, Any], key: str, label: str) -> str:
    value = job.get(key)
    if not isinstance(value, str) or not value.strip():
        raise PipelineError(f"Tâche incomplète : le champ « {label} » est manquant.")
    return value.strip()


def validate_job(job: dict[str, Any]) -> None:
    required_string(job, "title", "title")
    required_string(job, "description", "description")
    required_string(job, "voiceover_script", "voiceover_script")
    if job.get("format") not in ("vertical", "horizontal"):
        raise PipelineError("Tâche invalide : format vidéo inconnu.")
    if job.get("mode") not in ("auto", "approval"):
        raise PipelineError("Tâche invalide : mode de publication inconnu.")
    queries = job.get("pixabay_search_queries")
    if not isinstance(queries, list) or not any(isinstance(q, str) and q.strip() for q in queries):
        raise PipelineError("Tâche invalide : aucune requête de recherche Pixabay.")


def run_generate(cfg: Settings, job: dict[str, Any]) -> None:
    validate_job(job)
    status = str(job.get("status") or "")
    if status in ("published", "rejected"):
        log(f"Tâche déjà au statut « {status} » : aucun rendu nécessaire.")
        return

    require_callback(cfg, "generating")
    final_path, info = render_video(cfg, job)

    if job.get("mode") == "approval":
        write_github_output("awaiting_approval", "true")
        log(
            "Rendu terminé. La vidéo va être archivée 30 jours, puis la tâche sera "
            "marquée « en attente de validation »."
        )
        return

    require_callback(cfg, "uploading")
    access_token = get_access_token(cfg)
    upload_to_youtube(cfg, job, final_path, access_token, info)


def run_approve(cfg: Settings, job: dict[str, Any]) -> None:
    validate_job(job)
    status = str(job.get("status") or "")
    if status == "published":
        log("Tâche déjà publiée : rien à faire.")
        return
    if status == "rejected":
        raise PipelineError("La tâche a été rejetée : la publication est annulée.")
    if job.get("mode") != "approval":
        raise PipelineError("La tâche n'est pas en mode validation avant publication.")

    run_id = str(job.get("workflowRunId") or "").strip()
    if not re.fullmatch(r"\d{1,30}", run_id):
        raise PipelineError(
            "Identifiant du run de rendu introuvable : rejetez la tâche et relancez une génération."
        )

    final_path = cfg.work_dir / "final.mp4"
    download_artifact(cfg, run_id, final_path)
    fmt = "vertical" if str(job.get("format")) == "vertical" else "horizontal"
    expected_duration = probe_duration(final_path)
    info = validate_rendered_video(final_path, expected_duration, fmt)
    log(
        f"Vidéo approuvée validée : {info['width']}×{info['height']}, "
        f"{info['duration']:.1f} s, {info['size'] / 1048576:.1f} Mo."
    )

    require_callback(cfg, "uploading")
    access_token = get_access_token(cfg)
    upload_to_youtube(cfg, job, final_path, access_token, info)


def cmd_run(cfg: Settings) -> None:
    reset_workdir(cfg.work_dir)
    try:
        job = app_get_job(cfg)
        if cfg.action == "approve":
            log("Mode : publication d'une vidéo approuvée.")
            run_approve(cfg, job)
        else:
            log("Mode : rendu d'une nouvelle vidéo.")
            run_generate(cfg, job)
    except Exception as exc:  # noqa: BLE001
        message = format_exception_message(exc)
        write_error(cfg, message)
        log(f"ÉCHEC : {message}")
        if not isinstance(exc, PublishedCallbackError):
            post_callback(cfg, "failed", errorMessage=message[:4000])
        raise


def cmd_finalize_approval(cfg: Settings) -> None:
    final_path = cfg.work_dir / "final.mp4"
    if not final_path.exists() or final_path.stat().st_size < 10_000:
        raise PipelineError("Vidéo finale introuvable pour la mise en attente de validation.")
    if not re.fullmatch(r"\d{1,30}", cfg.github_run_id):
        raise PipelineError("GITHUB_RUN_ID manquant : impossible d'associer le run à la validation.")
    require_callback(cfg, "awaiting_approval", workflowRunId=cfg.github_run_id)
    log("Tâche placée en attente de validation. La vidéo reste disponible 30 jours.")


def cmd_report_failure(cfg: Settings) -> None:
    try:
        published_path = cfg.work_dir / "published.json"
        if published_path.exists():
            try:
                data = json.loads(published_path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                data = {}
            video_id = data.get("videoId") if isinstance(data, dict) else None
            url = data.get("url") if isinstance(data, dict) else None
            if (
                isinstance(video_id, str)
                and re.fullmatch(r"[A-Za-z0-9_-]{5,40}", video_id)
                and isinstance(url, str)
                and url.startswith("https://")
            ):
                post_callback(cfg, "published", youtubeVideoId=video_id, youtubeUrl=url)
                log(
                    "La vidéo a déjà été publiée sur YouTube : le statut « published » est "
                    "renvoyé et la tâche n'est pas passée en échec."
                )
                return

        error_path = cfg.work_dir / "error.txt"
        message = ""
        if error_path.exists():
            try:
                message = error_path.read_text(encoding="utf-8", errors="replace").strip()
            except OSError:
                message = ""

        if not message:
            if cfg.github_repository and re.fullmatch(r"\d{1,30}", cfg.github_run_id):
                run_url = (
                    f"https://github.com/{cfg.github_repository}/actions/runs/{cfg.github_run_id}"
                )
                message = (
                    "Le workflow GitHub Actions a échoué avant la fin du rendu. "
                    f"Consultez le détail du run : {run_url}"
                )
            else:
                message = "Le workflow GitHub Actions a échoué avant la fin du rendu."

        post_callback(cfg, "failed", errorMessage=message[:4000])
        log("Échec signalé à AutoCM.")
    except Exception as exc:  # noqa: BLE001 - l'étape de secours ne doit jamais masquer l'échec
        log(f"Avertissement : impossible de signaler l'échec à AutoCM ({format_exception_message(exc)}).")


def main(argv: list[str]) -> int:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
        except Exception:  # noqa: BLE001
            pass

    if len(argv) < 2 or argv[1] not in ("run", "finalize-approval", "report-failure"):
        print(
            "Usage : python scripts/render_video.py <run|finalize-approval|report-failure>",
            file=sys.stderr,
        )
        return 2
    command = argv[1]

    try:
        if command == "run":
            action = os.environ.get("ACTION", "generate").strip().lower() or "generate"
            cfg = load_settings(need_pixabay=(action == "generate"))
            cmd_run(cfg)
        elif command == "finalize-approval":
            cfg = load_settings(need_pixabay=False)
            cmd_finalize_approval(cfg)
        else:
            cfg = load_settings(need_pixabay=False)
            cmd_report_failure(cfg)
        return 0
    except Exception as exc:  # noqa: BLE001
        message = format_exception_message(exc)
        print(f"[AutoCM] ERREUR : {message}", file=sys.stderr, flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
