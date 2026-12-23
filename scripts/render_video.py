#!/usr/bin/env python3
"""AutoCM — moteur de rendu, QA technique et distribution multi-plateformes.

Trois modes, appelés par .github/workflows/youtube-pipeline.yml :

  python scripts/render_video.py run
      Génère les images IA (Pollinations / Hugging Face), la voix off
      expressive (edge-tts, repli gTTS), les sous-titres ASS, le montage FFmpeg
      calé sur la durée exacte, la miniature, les images de post et le paquet
      de distribution. En mode validation ou dry-run, l'artefact est archivé
      puis la tâche passe en attente. En mode auto, la vidéo est publiée sur
      YouTube (miniature incluse) puis en cross-post TikTok / Facebook si les
      jetons sont présents (sinon ignorés, jamais bloquants).

  python scripts/render_video.py finalize-approval
      Marque la tâche `awaiting_approval` avec l'identifiant du run de rendu.

  python scripts/render_video.py report-failure
      Signale l'échec exact à AutoCM (ou renvoie `published` si la vidéo est
      déjà déposée sur YouTube).

Le script ne journalise jamais CRON_SECRET ni aucun jeton.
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
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlencode

import requests

GITHUB_API = "https://api.github.com"
YOUTUBE_UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos"
YOUTUBE_THUMB_URL = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set"
TIKTOK_INIT_URL = "https://open.tiktokapis.com/v2/post/publish/video/init/"
FACEBOOK_GRAPH = "https://graph.facebook.com/v21.0"
POLLINATIONS_URL = "https://image.pollinations.ai/prompt/"
HF_IMAGE_URL = "https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell"
USER_AGENT = "AutoCM-Pipeline/2.0"

DURATION_TOLERANCE_SEC = 1.5
AV_SYNC_TOLERANCE_SEC = 0.6
MAX_SCENES = 12
MAX_IMAGES = 12

VIDEO_PRESETS = {
    "vertical": {
        "width": 1080,
        "height": 1920,
        "image_width": 768,
        "image_height": 1344,
        "font_size": 64,
        "outline": 5,
        "shadow": 2,
        "margin_h": 68,
        "margin_v": 340,
        "max_chars": 26,
        "thumb_width": 1080,
        "thumb_height": 1920,
        "thumb_font": 92,
    },
    "horizontal": {
        "width": 1920,
        "height": 1080,
        "image_width": 1344,
        "image_height": 768,
        "font_size": 56,
        "outline": 4,
        "shadow": 2,
        "margin_h": 120,
        "margin_v": 84,
        "max_chars": 46,
        "thumb_width": 1280,
        "thumb_height": 720,
        "thumb_font": 82,
    },
}

VOICE_STYLES = {
    "fr-FR-DeniseNeural": ("+4%", "+2Hz"),
    "fr-FR-HenriNeural": ("+4%", "-2Hz"),
    "fr-FR-EloiseNeural": ("+3%", "+3Hz"),
    "en-US-JennyNeural": ("+4%", "+2Hz"),
    "en-US-GuyNeural": ("+4%", "-2Hz"),
    "en-US-AriaNeural": ("+4%", "+2Hz"),
}
DEFAULT_VOICES = {"fr": "fr-FR-DeniseNeural", "en": "en-US-JennyNeural"}

MOTIONS = ["zoom-in", "zoom-out", "pan-left", "pan-right"]
TRANSITIONS = ["fade", "slideleft", "dissolve"]


class PipelineError(Exception):
    """Erreur lisible par l'utilisateur, sans secret."""


class PublishedCallbackError(PipelineError):
    """La vidéo est publiée sur YouTube mais le rappel final a échoué."""


class BlockedError(PipelineError):
    """Contenu bloqué par le contrôle qualité (statut `blocked`)."""


@dataclass
class Settings:
    app_url: str
    cron_secret: str
    job_id: str
    action: str
    work_dir: Path
    github_token: str
    github_repository: str
    github_run_id: str
    privacy_status: str
    tiktok_privacy: str
    image_provider: str
    hf_token: str
    pollinations_token: str
    tiktok_token: str
    facebook_page_id: str
    facebook_token: str
    force_dry_run: bool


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


def load_settings() -> Settings:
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

    raw_work_dir = os.environ.get("WORK_DIR", "").strip()
    work_dir = Path(raw_work_dir) if raw_work_dir else Path.cwd() / "autocm-work"
    provider = (os.environ.get("IMAGE_PROVIDER", "pollinations").strip().lower() or "pollinations")
    if provider not in ("pollinations", "huggingface"):
        provider = "pollinations"

    return Settings(
        app_url=app_url,
        cron_secret=cron_secret,
        job_id=job_id,
        action=action,
        work_dir=work_dir,
        github_token=os.environ.get("GITHUB_TOKEN", "").strip(),
        github_repository=os.environ.get("GITHUB_REPOSITORY", "").strip(),
        github_run_id=os.environ.get("GITHUB_RUN_ID", "").strip(),
        privacy_status=normalize_privacy(os.environ.get("YOUTUBE_PRIVACY_STATUS")),
        tiktok_privacy=(os.environ.get("TIKTOK_PRIVACY_STATUS", "SELF_ONLY").strip().upper()
                        or "SELF_ONLY"),
        image_provider=provider,
        hf_token=os.environ.get("HF_TOKEN", "").strip(),
        pollinations_token=os.environ.get("POLLINATIONS_TOKEN", "").strip(),
        tiktok_token=os.environ.get("TIKTOK_ACCESS_TOKEN", "").strip(),
        facebook_page_id=os.environ.get("FACEBOOK_PAGE_ID", "").strip(),
        facebook_token=os.environ.get("FACEBOOK_PAGE_ACCESS_TOKEN", "").strip(),
        force_dry_run=os.environ.get("DRY_RUN", "").strip().lower() in ("1", "true", "yes"),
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
                "ffprobe", "-v", "error", "-print_format", "json",
                "-show_format", "-show_streams", str(path),
            ],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=90,
        )
    except FileNotFoundError as exc:
        raise PipelineError("ffprobe est introuvable. FFmpeg doit être installé sur le runner.") from exc
    except subprocess.TimeoutExpired as exc:
        raise PipelineError(f"ffprobe a dépassé le temps limite pour {path.name}.") from exc
    if process.returncode != 0:
        raise PipelineError(f"ffprobe n'a pas pu lire {path.name} : {tail_text(process.stderr, 600)}")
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


def run_command(command: list[str], timeout: int, label: str) -> None:
    try:
        process = subprocess.run(
            command, capture_output=True, text=True, encoding="utf-8",
            errors="replace", timeout=timeout,
        )
    except FileNotFoundError as exc:
        raise PipelineError(f"{label} : binaire introuvable sur le runner.") from exc
    except subprocess.TimeoutExpired as exc:
        raise PipelineError(f"{label} : temps maximal dépassé.") from exc
    if process.returncode != 0:
        detail = tail_text((process.stderr or process.stdout or "").strip(), 1600)
        raise PipelineError(f"{label} a échoué (code {process.returncode}) : {detail or 'aucun détail'}")


# --------------------------------------------------------------------------- #
# Images IA                                                                   #
# --------------------------------------------------------------------------- #

def character_sheet(job: dict[str, Any]) -> str:
    name = str(job.get("characterName") or job.get("character_name") or "Nova").strip() or "Nova"
    color = str(job.get("characterColor") or job.get("character_color") or "bleu").strip().lower() or "bleu"
    return (
        f"{name}: same recurring animated character in every image, a stylized friendly young "
        f"storyteller with {color} glowing eyes, {color} hoodie, {color} neon rim light, "
        "consistent face proportions and hairstyle, clean 3D animation style"
    )


def _download_image(fetch_url: str, destination: Path, headers: dict[str, str] | None = None) -> bool:
    try:
        response = requests.get(fetch_url, headers=headers or {"User-Agent": USER_AGENT}, timeout=(15, 120))
        if response.status_code != 200:
            return False
        content = response.content
        if len(content) < 1024:
            return False
        destination.write_bytes(content)
        return True
    except requests.RequestException:
        return False


def generate_image(
    cfg: Settings,
    prompt: str,
    width: int,
    height: int,
    seed: int,
    destination: Path,
) -> bool:
    """Génère une image IA avec plusieurs tentatives et fournisseurs."""
    destination.unlink(missing_ok=True)
    if cfg.image_provider == "huggingface" and cfg.hf_token:
        try:
            response = requests.post(
                HF_IMAGE_URL,
                headers={
                    "Authorization": f"Bearer {cfg.hf_token}",
                    "Content-Type": "application/json",
                    "Accept": "image/jpeg",
                    "User-Agent": USER_AGENT,
                },
                json={"inputs": prompt[:1200], "parameters": {"width": width, "height": height}},
                timeout=(15, 120),
            )
            if response.status_code == 200 and len(response.content) >= 1024:
                destination.write_bytes(response.content)
                return True
        except requests.RequestException:
            pass
        log("Hugging Face indisponible pour cette image : repli sur Pollinations.")

    params: dict[str, Any] = {
        "width": width, "height": height, "seed": seed, "nologo": "true", "model": "flux",
    }
    if cfg.pollinations_token:
        params["token"] = cfg.pollinations_token
    base = POLLINATIONS_URL + quote(prompt[:1500], safe="")
    for attempt in range(3):
        params["model"] = "flux" if attempt % 2 == 0 else "turbo"
        params["seed"] = seed + attempt
        url = base + "?" + urlencode(params)
        if _download_image(url, destination):
            return True
        time.sleep(1.5 * (attempt + 1))
    return False


def fallback_image(destination: Path, width: int, height: int, color: str = "0x101828") -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    run_command(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-f", "lavfi", "-i", f"color=c={color}:s={width}x{height}:d=1",
            "-frames:v", "1", str(destination),
        ],
        timeout=60,
        label="Image de secours",
    )


# --------------------------------------------------------------------------- #
# Voix off                                                                    #
# --------------------------------------------------------------------------- #

async def _edge_tts_save(text: str, voice: str, rate: str, pitch: str, destination: Path) -> None:
    import edge_tts

    communicate = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch)
    await communicate.save(str(destination))


def synthesize_voiceover(job: dict[str, Any], work_dir: Path) -> tuple[Path, float]:
    script = " ".join(str(job.get("voiceoverScript") or job.get("voiceover_script") or "").split())
    if not script:
        raise PipelineError("Le script de voix off est vide.")

    audio_path = work_dir / "voiceover.mp3"
    audio_path.unlink(missing_ok=True)
    language = str(job.get("language") or "fr").lower()
    voice = str(job.get("voice") or DEFAULT_VOICES.get(language, DEFAULT_VOICES["fr"]))
    rate, pitch = VOICE_STYLES.get(voice, ("+4%", "+2Hz"))

    edge_error = ""
    try:
        asyncio.run(_edge_tts_save(script, voice, rate, pitch, audio_path))
        if not audio_path.exists() or audio_path.stat().st_size < 1024:
            raise RuntimeError("fichier audio vide")
        duration = probe_duration(audio_path)
        if duration < 1.0:
            raise RuntimeError("audio trop court")
        log(f"Voix off générée avec edge-tts ({voice}, débit {rate}, hauteur {pitch}) : {duration:.1f} s.")
        return audio_path, duration
    except Exception as exc:  # noqa: BLE001 - repli gTTS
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


def fit_audio_filter(audio_duration: float, target: float, input_index: int) -> str:
    """Recale l'audio sur la durée exacte : atempo puis bourrage/coupe."""
    parts: list[str] = []
    if audio_duration > target + 0.05 and target > 0:
        factor = audio_duration / target
        while factor > 2.0:
            parts.append("atempo=2.0")
            factor /= 2.0
        while factor < 0.5:
            parts.append("atempo=0.5")
            factor /= 0.5
        parts.append(f"atempo={factor:.4f}")
    chain = ",".join(parts)
    if chain:
        chain += ","
    return (
        f"[{input_index}:a]{chain}apad=whole_dur={target:.3f},"
        f"loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,"
        f"atrim=0:{target:.3f},asetpts=PTS-STARTPTS[aout]"
    )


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
        group = lines[index:index + max_lines]
        if len(group) == 1 and len(group[0]) < max_chars // 3 and index > 0:
            previous = chunks[-1].split("\n")
            if len(previous) < max_lines:
                chunks[-1] = "\n".join(previous + group)
                continue
        chunks.append("\n".join(group))
    return chunks


def build_subtitles(job: dict[str, Any], target: float, fmt: str, destination: Path) -> Path:
    preset = VIDEO_PRESETS[fmt]
    max_chars = int(preset["max_chars"])
    content = job.get("content") if isinstance(job.get("content"), dict) else {}
    segments = content.get("segments") if isinstance(content.get("segments"), list) else []

    cues: list[tuple[float, float, str]] = []
    for segment in segments:
        if not isinstance(segment, dict):
            continue
        text = " ".join(str(segment.get("text") or "").split())
        if not text:
            continue
        start = max(0.0, parse_float(segment.get("startSec")))
        end = min(target, parse_float(segment.get("endSec")))
        if end <= start:
            continue
        chunks = split_caption_chunks(text, max_chars)
        if not chunks:
            continue
        weights = [max(1, len(re.sub(r"[^A-Za-zÀ-ÿ0-9]", "", chunk))) for chunk in chunks]
        total = sum(weights) or 1
        cursor = start
        for index, chunk in enumerate(chunks):
            chunk_text = chunk.replace("\n", "\\N")
            chunk_end = end if index == len(chunks) - 1 else cursor + (end - start) * weights[index] / total
            cues.append((cursor, max(cursor + 0.05, chunk_end), chunk_text))
            cursor = chunk_end

    if not cues:
        script = " ".join(str(job.get("voiceoverScript") or job.get("voiceover_script") or "").split())
        chunks = split_caption_chunks(script, max_chars)
        if not chunks:
            raise PipelineError("Impossible de générer les sous-titres : script vide.")
        weights = [max(1, len(re.sub(r"[^A-Za-zÀ-ÿ0-9]", "", chunk))) for chunk in chunks]
        total = sum(weights) or 1
        cursor = 0.0
        for index, chunk in enumerate(chunks):
            chunk_end = target if index == len(chunks) - 1 else cursor + target * weights[index] / total
            cues.append((cursor, max(cursor + 0.05, chunk_end), chunk.replace("\n", "\\N")))
            cursor = chunk_end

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
    lines = [
        f"Dialogue: 0,{ass_time(start)},{ass_time(end)},Default,,0,0,0,,{ass_escape(text)}"
        for start, end, text in cues
    ]
    destination.write_text(header + "\n".join(lines) + "\n", encoding="utf-8")
    return destination


# --------------------------------------------------------------------------- #
# Plan de montage                                                             #
# --------------------------------------------------------------------------- #

def build_scene_plan(target: float) -> tuple[float, float, list[dict[str, Any]]]:
    scene_count = max(1, min(MAX_SCENES, int(math.ceil(target / 4.5)), max(1, int(target // 2))))
    transition = 0.35 if target >= 8 else 0.2
    if scene_count == 1:
        scene_duration = target
    else:
        scene_duration = (target + (scene_count - 1) * transition) / scene_count
    scenes: list[dict[str, Any]] = []
    for index in range(scene_count):
        scenes.append(
            {
                "index": index,
                "duration": scene_duration,
                "motion": MOTIONS[index % len(MOTIONS)],
                "transition": TRANSITIONS[index % len(TRANSITIONS)],
            }
        )
    return scene_count, transition, scenes


def scene_prompts(job: dict[str, Any], scene_count: int) -> list[str]:
    content = job.get("content") if isinstance(job.get("content"), dict) else {}
    sheet = character_sheet(job)
    fmt = "horizontal" if str(job.get("format")) == "horizontal" else "vertical"
    orientation = "wide 16:9 cinematic frame" if fmt == "horizontal" else "tall 9:16 vertical frame"
    raw: list[str] = []
    visual_prompts = content.get("visualPrompts")
    if isinstance(visual_prompts, list):
        raw = [str(item).strip() for item in visual_prompts if isinstance(item, str) and item.strip()]
    if not raw:
        segments = content.get("segments")
        if isinstance(segments, list):
            raw = [
                str(seg.get("visualPrompt")).strip()
                for seg in segments
                if isinstance(seg, dict) and str(seg.get("visualPrompt") or "").strip()
            ]
    if not raw:
        queries = job.get("pixabaySearchQueries") or job.get("pixabay_search_queries")
        if isinstance(queries, list):
            raw = [str(item).strip() for item in queries if isinstance(item, str) and item.strip()]
    if not raw:
        raw = [str(job.get("title") or "original story scene")]

    prompts: list[str] = []
    for index in range(scene_count):
        scene = raw[index % len(raw)][:420]
        if "Character sheet:" not in scene:
            scene = f"{orientation}. scene {index + 1}. {scene}. Character sheet: {sheet}. High detail, cinematic lighting, dramatic contrast, no text, no watermark, no logo."
        prompts.append(scene)
    return prompts


def build_frame_filter(motion: str, frames: int) -> str:
    if motion == "zoom-out":
        zoom = "z='max(1.18-0.0012*on,1.0)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'"
    elif motion == "pan-left":
        zoom = f"z='1.12':x='(iw-iw/zoom)*(1-on/{frames})':y='ih/2-(ih/zoom/2)'"
    elif motion == "pan-right":
        zoom = f"z='1.12':x='(iw-iw/zoom)*(on/{frames})':y='ih/2-(ih/zoom/2)'"
    else:
        zoom = "z='min(1.0+0.0012*on,1.18)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'"
    return zoom


def render_video(cfg: Settings, job: dict[str, Any]) -> dict[str, Any]:
    fmt = "horizontal" if str(job.get("format")) == "horizontal" else "vertical"
    preset = VIDEO_PRESETS[fmt]
    width, height = int(preset["width"]), int(preset["height"])
    work_dir = cfg.work_dir
    images_dir = work_dir / "images"
    if images_dir.exists():
        shutil.rmtree(images_dir, ignore_errors=True)
    images_dir.mkdir(parents=True, exist_ok=True)

    raw_target = job.get("targetDurationSec") or job.get("target_duration_sec") or 60
    target = float(min(600, max(10, int(parse_float(raw_target) or 60))))

    # 1. Voix off
    log("Étape 1/6 : synthèse de la voix off expressive.")
    audio_path, audio_duration = synthesize_voiceover(job, work_dir)
    log(f"Voix off : {audio_duration:.1f} s pour une cible de {target:.0f} s.")

    # 2. Plan de montage et images IA
    scene_count, transition, scenes = build_scene_plan(target)
    prompts = scene_prompts(job, scene_count)
    log(f"Étape 2/6 : génération de {scene_count} image(s) IA ({cfg.image_provider}).")
    image_paths: list[Path] = []
    for index, prompt in enumerate(prompts):
        destination = images_dir / f"scene_{index:02d}.jpg"
        ok = generate_image(
            cfg, prompt, int(preset["image_width"]), int(preset["image_height"]),
            1000 + index * 17, destination,
        )
        if not ok:
            log(f"Image {index + 1} indisponible après 3 tentatives : repli sur une image unie.")
            fallback_image(destination, int(preset["image_width"]), int(preset["image_height"]))
        image_paths.append(destination)

    # 3. Sous-titres
    log("Étape 3/6 : génération des sous-titres synchronisés.")
    subtitles_path = build_subtitles(job, target, fmt, work_dir / "subtitles.ass")

    # 4. Montage FFmpeg (Ken Burns + transitions + sous-titres)
    log("Étape 4/6 : montage FFmpeg calé sur la durée exacte.")
    draft_path = work_dir / "video_no_audio.mp4"
    final_path = work_dir / "final.mp4"
    draft_path.unlink(missing_ok=True)
    final_path.unlink(missing_ok=True)

    inputs: list[str] = []
    filter_parts: list[str] = []
    for index, scene in enumerate(scenes):
        duration = float(scene["duration"])
        frames = max(2, int(round(duration * 30)))
        inputs.extend(["-loop", "1", "-framerate", "30", "-t", f"{duration:.3f}", "-i", str(image_paths[index])])
        zoom = build_frame_filter(str(scene["motion"]), frames)
        filter_parts.append(
            f"[{index}:v]scale={width * 2}:{height * 2}:force_original_aspect_ratio=increase,"
            f"crop={width * 2}:{height * 2},"
            f"zoompan={zoom}:d=1:s={width}x{height}:fps=30,"
            f"trim=duration={duration:.3f},setpts=PTS-STARTPTS,format=yuv420p[v{index}]"
        )

    current = "v0"
    if scene_count > 1:
        for index in range(1, scene_count):
            out_label = f"x{index}"
            offset = index * (float(scenes[index]["duration"]) - transition)
            transition_name = str(scenes[index]["transition"])
            filter_parts.append(
                f"[{current}][v{index}]xfade=transition={transition_name}:"
                f"duration={transition:.3f}:offset={max(0.0, offset):.3f}[{out_label}]"
            )
            current = out_label

    subs_value = subtitles_path.as_posix().replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'")
    filter_parts.append(f"[{current}]ass=filename='{subs_value}'[vout]")

    audio_index = scene_count
    inputs.extend(["-i", str(audio_path)])
    filter_parts.append(fit_audio_filter(audio_duration, target, audio_index))

    command = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "warning", "-nostdin",
        *inputs,
        "-filter_complex", ";".join(filter_parts),
        "-map", "[vout]", "-map", "[aout]",
        "-t", f"{target:.3f}",
        "-c:v", "libx264", "-preset", "medium", "-crf", "20",
        "-profile:v", "high", "-level:v", "4.2", "-pix_fmt", "yuv420p", "-r", "30",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        "-movflags", "+faststart", "-max_muxing_queue_size", "2048",
        str(final_path),
    ]
    run_command(command, timeout=2400, label="FFmpeg (montage vidéo)")
    if not final_path.exists() or final_path.stat().st_size < 10_000:
        raise PipelineError("Le fichier vidéo final est absent ou vide.")
    log(f"Montage terminé : {final_path.stat().st_size / 1048576:.1f} Mo.")

    # 5. Miniature
    log("Étape 5/6 : génération de la miniature.")
    content = job.get("content") if isinstance(job.get("content"), dict) else {}
    thumb_prompt = str(content.get("thumbnailPrompt") or "").strip()
    if not thumb_prompt:
        thumb_prompt = scene_prompts(job, 1)[0]
    thumb_text = sanitize_thumbnail_text(
        str(content.get("thumbnailText") or job.get("title") or "A VOIR")
    )
    thumb_base = work_dir / "thumbnail_base.jpg"
    thumb_path = work_dir / "thumbnail.jpg"
    tw, th = int(preset["thumb_width"]), int(preset["thumb_height"])
    if not generate_image(cfg, thumb_prompt, tw, th, 777, thumb_base):
        log("Image de miniature indisponible : repli sur une image unie.")
        fallback_image(thumb_base, tw, th, "0x1d2a4a")
    build_thumbnail(thumb_base, thumb_path, thumb_text, tw, th, int(preset["thumb_font"]))

    # 6. Images de post + paquet de distribution
    log("Étape 6/6 : images de publication et paquet de distribution.")
    posts = build_image_posts(cfg, job, fmt, work_dir, image_paths[0])
    package = build_package(cfg, job, target, fmt, posts)
    (work_dir / "package.json").write_text(
        json.dumps(package, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    return {
        "final_path": final_path,
        "audio_path": audio_path,
        "audio_duration": audio_duration,
        "subtitles_path": subtitles_path,
        "thumbnail_path": thumb_path,
        "thumbnail_text": thumb_text,
        "posts": posts,
        "package": package,
        "target": target,
        "format": fmt,
        "scene_count": scene_count,
    }


# --------------------------------------------------------------------------- #
# Miniature, posts, paquet                                                    #
# --------------------------------------------------------------------------- #

def sanitize_thumbnail_text(text: str) -> str:
    cleaned = re.sub(r"[^\w\s'’!?-]", "", text, flags=re.UNICODE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip().upper()
    if not cleaned:
        return "A VOIR ABSOLUMENT"
    words = cleaned.split(" ")[:4]
    result = " ".join(words)
    return result[:28].strip() or "A VOIR ABSOLUMENT"


def escape_drawtext(text: str) -> str:
    return (
        text.replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'")
        .replace("%", "\\%").replace(",", "\\,")
    )


def find_font() -> str | None:
    for candidate in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ):
        if os.path.exists(candidate):
            return candidate
    return None


def build_thumbnail(base: Path, destination: Path, text: str, width: int, height: int, font_size: int) -> None:
    font = find_font()
    words = text.split(" ")
    if len(text) > 14 and len(words) > 1:
        mid = max(1, len(words) // 2)
        lines = [" ".join(words[:mid]), " ".join(words[mid:])]
    else:
        lines = [text]
    filters = [
        f"scale={width}:{height}:force_original_aspect_ratio=increase",
        f"crop={width}:{height}",
    ]
    total_height = font_size * 1.15 * len(lines)
    start_y = int(height * 0.72 - total_height / 2)
    for index, line in enumerate(lines):
        fontfile = f"fontfile='{font}':" if font else ""
        y = start_y + int(index * font_size * 1.15)
        filters.append(
            f"drawtext={fontfile}text='{escape_drawtext(line)}':"
            f"fontcolor=white:fontsize={font_size}:borderw=8:bordercolor=black:"
            f"box=1:boxcolor=black@0.45:boxborderw=26:"
            f"x=(w-text_w)/2:y={y}"
        )
    destination.unlink(missing_ok=True)
    run_command(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(base),
            "-vf", ",".join(filters), "-frames:v", "1", "-q:v", "2", str(destination),
        ],
        timeout=120,
        label="Miniature FFmpeg",
    )
    if not destination.exists() or destination.stat().st_size < 2048:
        shutil.copyfile(base, destination)


def build_image_posts(
    cfg: Settings, job: dict[str, Any], fmt: str, work_dir: Path, fallback_source: Path
) -> list[str]:
    preset = VIDEO_PRESETS[fmt]
    content = job.get("content") if isinstance(job.get("content"), dict) else {}
    raw_count = job.get("imageCount") or job.get("image_count") or 1
    count = int(parse_float(raw_count)) or 1
    if count not in (1, 3, 5, 10):
        count = 1
    count = min(count, MAX_IMAGES)
    prompts_raw = content.get("imagePostPrompts")
    prompts: list[str] = []
    if isinstance(prompts_raw, list):
        prompts = [str(item).strip() for item in prompts_raw if isinstance(item, str) and item.strip()]
    topic = str(job.get("title") or "story").strip()[:200]
    sheet = character_sheet(job)
    orientation = "wide 16:9 editorial frame" if fmt == "horizontal" else "tall 9:16 vertical social post"
    while len(prompts) < count:
        prompts.append(
            f"{orientation}, slide {len(prompts) + 1} of {count}. Topic: {topic}. "
            f"Character sheet: {sheet}. Clean composition, cinematic lighting, no text, no watermark."
        )

    posts_dir = work_dir / "posts"
    if posts_dir.exists():
        shutil.rmtree(posts_dir, ignore_errors=True)
    posts_dir.mkdir(parents=True, exist_ok=True)
    width, height = int(preset["image_width"]), int(preset["image_height"])
    paths: list[str] = []
    for index in range(count):
        destination = posts_dir / f"post_{index + 1:02d}.jpg"
        ok = generate_image(cfg, prompts[index], width, height, 3000 + index * 23, destination)
        if not ok:
            log(f"Image de post {index + 1} indisponible : repli sur la première scène.")
            try:
                run_command(
                    [
                        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                        "-i", str(fallback_source),
                        "-vf", f"scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}",
                        "-frames:v", "1", "-q:v", "2", str(destination),
                    ],
                    timeout=90,
                    label="Image de post (repli)",
                )
            except PipelineError:
                fallback_image(destination, width, height)
        paths.append(f"posts/{destination.name}")
    log(f"{count} image(s) de publication générée(s).")
    return paths


def build_package(
    cfg: Settings, job: dict[str, Any], target: float, fmt: str, posts: list[str]
) -> dict[str, Any]:
    title = str(job.get("title") or "").strip()[:100]
    description = str(job.get("description") or "").strip()[:4500]
    raw_tags = job.get("tags")
    tags: list[str] = []
    if isinstance(raw_tags, list):
        tags = [str(tag).replace("#", "").strip()[:60] for tag in raw_tags if str(tag).strip()]
    hashtags: list[str] = []
    for tag in tags:
        cleaned = re.sub(r"[^\w]", "", tag, flags=re.UNICODE)
        if cleaned:
            item = f"#{cleaned}"
            if item.lower() not in [h.lower() for h in hashtags]:
                hashtags.append(item)
        if len(hashtags) >= 5:
            break
    raw_platforms = job.get("platforms")
    platforms = (
        [str(p) for p in raw_platforms]
        if isinstance(raw_platforms, list) and raw_platforms
        else ["youtube"]
    )
    if "youtube" not in platforms:
        platforms.insert(0, "youtube")
    return {
        "jobId": cfg.job_id,
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "format": fmt,
        "targetDurationSec": int(target),
        "dryRun": bool(job.get("dryRun") or job.get("dry_run") or cfg.force_dry_run),
        "platforms": platforms,
        "files": {
            "video": "final.mp4",
            "thumbnail": "thumbnail.jpg",
            "subtitles": "subtitles.ass",
            "posts": posts,
        },
        "youtube": {
            "title": title,
            "description": description,
            "tags": tags[:15],
            "privacyStatus": cfg.privacy_status,
            "categoryId": "27",
        },
        "tiktok": {
            "caption": f"{title} {' '.join(hashtags)}".strip()[:2200],
            "hashtags": hashtags,
            "privacyStatus": cfg.tiktok_privacy,
            "tokenConfigured": bool(cfg.tiktok_token),
        },
        "facebook": {
            "description": f"{description}\n\n{' '.join(hashtags)}".strip()[:5000],
            "hashtags": hashtags,
            "pageConfigured": bool(cfg.facebook_page_id and cfg.facebook_token),
        },
        "posts": {"count": len(posts), "files": posts},
    }


# --------------------------------------------------------------------------- #
# QA technique                                                                #
# --------------------------------------------------------------------------- #

def technical_qa(
    target: float,
    fmt: str,
    video_path: Path,
    subtitle_path: Path,
    thumbnail_path: Path,
) -> list[str]:
    issues: list[str] = []
    preset = VIDEO_PRESETS[fmt]
    if not video_path.exists() or video_path.stat().st_size < 10_000:
        return ["Fichier vidéo final absent ou vide."]
    probe = run_ffprobe(video_path)
    videos, audios = stream_types(probe)
    if not videos or not audios:
        return ["La vidéo finale ne contient pas de piste vidéo et audio."]
    video, audio = videos[0], audios[0]
    if video.get("codec_name") != "h264":
        issues.append(f"Codec vidéo inattendu : {video.get('codec_name') or 'inconnu'} (H.264 attendu).")
    if audio.get("codec_name") != "aac":
        issues.append(f"Codec audio inattendu : {audio.get('codec_name') or 'inconnu'} (AAC attendu).")
    width = int(parse_float(video.get("width")))
    height = int(parse_float(video.get("height")))
    if width != int(preset["width"]) or height != int(preset["height"]):
        issues.append(
            f"Résolution {width}×{height} différente de {preset['width']}×{preset['height']}."
        )
    duration = media_duration(probe)
    if abs(duration - target) > DURATION_TOLERANCE_SEC:
        issues.append(
            f"Durée finale {duration:.2f} s hors tolérance de la cible {target:.0f} s "
            f"(±{DURATION_TOLERANCE_SEC} s)."
        )
    video_duration = parse_float(video.get("duration")) or duration
    audio_duration = parse_float(audio.get("duration")) or media_duration(probe)
    if abs(video_duration - audio_duration) > AV_SYNC_TOLERANCE_SEC:
        issues.append(
            f"Désynchronisation audio/vidéo de {abs(video_duration - audio_duration):.2f} s."
        )
    if not subtitle_path.exists() or "Dialogue:" not in subtitle_path.read_text(encoding="utf-8", errors="replace"):
        issues.append("Sous-titres absents ou vides.")
    if not thumbnail_path.exists() or thumbnail_path.stat().st_size < 2048:
        issues.append("Miniature absente ou vide.")
    return issues


def validate_rendered_video(path: Path, expected_duration: float, fmt: str) -> dict[str, Any]:
    preset = VIDEO_PRESETS[fmt]
    if not path.exists() or path.stat().st_size < 10_000:
        raise PipelineError("Le fichier vidéo final est absent ou vide.")
    probe = run_ffprobe(path)
    videos, audios = stream_types(probe)
    if not videos or not audios:
        raise PipelineError("La vidéo finale ne contient pas de piste vidéo et audio.")
    video, audio = videos[0], audios[0]
    if video.get("codec_name") != "h264":
        raise PipelineError(f"Codec vidéo inattendu : {video.get('codec_name') or 'inconnu'} (H.264 attendu).")
    if audio.get("codec_name") != "aac":
        raise PipelineError(f"Codec audio inattendu : {audio.get('codec_name') or 'inconnu'} (AAC attendu).")
    width = int(parse_float(video.get("width")))
    height = int(parse_float(video.get("height")))
    if width != int(preset["width"]) or height != int(preset["height"]):
        raise PipelineError(
            f"Résolution inattendue : {width}×{height} "
            f"({preset['width']}×{preset['height']} attendu)."
        )
    duration = media_duration(probe)
    if abs(duration - expected_duration) > 2.0:
        raise PipelineError(
            f"Durée finale incohérente ({duration:.2f} s pour {expected_duration:.2f} s attendues)."
        )
    return {
        "width": width,
        "height": height,
        "duration": duration,
        "size": path.stat().st_size,
    }


# --------------------------------------------------------------------------- #
# YouTube, TikTok, Facebook                                                   #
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


def upload_thumbnail(access_token: str, video_id: str, thumbnail_path: Path) -> None:
    if not thumbnail_path.exists():
        log("Miniature absente : envoi ignoré.")
        return
    try:
        response = requests.post(
            YOUTUBE_THUMB_URL,
            params={"videoId": video_id, "uploadType": "media"},
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "image/jpeg",
                "User-Agent": USER_AGENT,
            },
            data=thumbnail_path.read_bytes(),
            timeout=(15, 90),
        )
        if response.status_code in (200, 201):
            log("Miniature envoyée sur YouTube.")
        else:
            log(f"AVERTISSEMENT : miniature refusée par YouTube (HTTP {response.status_code}) : {youtube_error_detail(response)}")
    except requests.RequestException as exc:
        log(f"AVERTISSEMENT : envoi de la miniature impossible ({type(exc).__name__}).")


def upload_to_youtube(
    cfg: Settings,
    package: dict[str, Any],
    video_path: Path,
    access_token: str,
    thumbnail_path: Path,
    info: dict[str, Any],
) -> tuple[str, str]:
    youtube = package.get("youtube") if isinstance(package.get("youtube"), dict) else {}
    title = str(youtube.get("title") or "").strip()[:100]
    if not title:
        raise PipelineError("Titre YouTube manquant.")
    description = str(youtube.get("description") or "").strip()[:4900]
    raw_tags = youtube.get("tags")
    tags = [str(tag)[:60] for tag in raw_tags if str(tag).strip()] if isinstance(raw_tags, list) else []
    size = video_path.stat().st_size
    privacy = cfg.privacy_status

    body = {
        "snippet": {
            "title": title,
            "description": description,
            "tags": tags[:15],
            "categoryId": "27",
        },
        "status": {"privacyStatus": privacy, "selfDeclaredMadeForKids": False},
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
            headers=headers, json=body, timeout=(15, 60),
        )
    except requests.RequestException as exc:
        raise PipelineError(f"Initialisation de l'envoi YouTube impossible ({type(exc).__name__}).") from exc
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
                upload_url, data=handle,
                headers={
                    "Content-Type": "video/mp4",
                    "Content-Length": str(size),
                    "User-Agent": USER_AGENT,
                },
                timeout=(30, 900),
            )
    except requests.RequestException as exc:
        raise PipelineError(f"Envoi de la vidéo vers YouTube interrompu ({type(exc).__name__}).") from exc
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
        json.dumps({"videoId": video_id, "url": url}, ensure_ascii=False), encoding="utf-8"
    )
    log(f"Vidéo publiée sur YouTube : {url} ({info['duration']:.1f} s)")
    upload_thumbnail(access_token, video_id, thumbnail_path)

    if not post_callback(cfg, "published", youtubeVideoId=video_id, youtubeUrl=url):
        raise PublishedCallbackError(
            f"La vidéo {video_id} a été publiée sur YouTube ({url}) mais AutoCM n'a pas pu "
            "enregistrer le statut. Le workflow va retenter l'enregistrement."
        )
    return video_id, url


def cross_post_tiktok(cfg: Settings, package: dict[str, Any], video_path: Path) -> None:
    if not cfg.tiktok_token:
        log("Cross-post TikTok ignoré : TIKTOK_ACCESS_TOKEN absent.")
        return
    tiktok = package.get("tiktok") if isinstance(package.get("tiktok"), dict) else {}
    size = video_path.stat().st_size
    privacy = str(tiktok.get("privacyStatus") or "SELF_ONLY").upper()
    if privacy not in ("PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"):
        privacy = "SELF_ONLY"
    try:
        init = requests.post(
            TIKTOK_INIT_URL,
            headers={
                "Authorization": f"Bearer {cfg.tiktok_token}",
                "Content-Type": "application/json; charset=UTF-8",
                "User-Agent": USER_AGENT,
            },
            json={
                "post_info": {
                    "title": str(tiktok.get("caption") or "")[:2200],
                    "privacy_level": privacy,
                    "disable_duet": False,
                    "disable_comment": False,
                    "disable_stitch": False,
                },
                "source_info": {
                    "source": "FILE_UPLOAD",
                    "video_size": size,
                    "chunk_size": size,
                    "total_chunk_count": 1,
                },
            },
            timeout=(15, 60),
        )
        if init.status_code not in (200, 201):
            log(f"AVERTISSEMENT : TikTok a refusé l'initialisation (HTTP {init.status_code}).")
            return
        data = init.json()
        upload_url = (
            data.get("data", {}).get("upload_url") if isinstance(data, dict) else None
        )
        if not isinstance(upload_url, str) or not upload_url.startswith("https://"):
            log("AVERTISSEMENT : TikTok n'a pas renvoyé d'URL d'envoi.")
            return
        with video_path.open("rb") as handle:
            upload = requests.put(
                upload_url,
                data=handle,
                headers={
                    "Content-Type": "video/mp4",
                    "Content-Length": str(size),
                    "Content-Range": f"bytes 0-{size - 1}/{size}",
                },
                timeout=(30, 900),
            )
        if upload.status_code in (200, 201, 206):
            log("Cross-post TikTok envoyé.")
        else:
            log(f"AVERTISSEMENT : envoi TikTok refusé (HTTP {upload.status_code}).")
    except (requests.RequestException, ValueError) as exc:
        log(f"AVERTISSEMENT : cross-post TikTok ignoré ({type(exc).__name__}).")


def cross_post_facebook(cfg: Settings, package: dict[str, Any], video_path: Path) -> None:
    if not (cfg.facebook_page_id and cfg.facebook_token):
        log("Cross-post Facebook ignoré : FACEBOOK_PAGE_ID ou FACEBOOK_PAGE_ACCESS_TOKEN absent.")
        return
    facebook = package.get("facebook") if isinstance(package.get("facebook"), dict) else {}
    try:
        start = requests.post(
            f"{FACEBOOK_GRAPH}/{cfg.facebook_page_id}/video_reels",
            data={"upload_phase": "start", "access_token": cfg.facebook_token},
            timeout=(15, 60),
        )
        if start.status_code != 200:
            log(f"AVERTISSEMENT : Facebook a refusé le démarrage du Reel (HTTP {start.status_code}).")
            return
        data = start.json()
        video_id = data.get("video_id") if isinstance(data, dict) else None
        upload_url = data.get("upload_url") if isinstance(data, dict) else None
        if not isinstance(video_id, str) or not isinstance(upload_url, str):
            log("AVERTISSEMENT : Facebook n'a pas renvoyé d'identifiants d'envoi.")
            return
        with video_path.open("rb") as handle:
            upload = requests.post(
                upload_url,
                headers={
                    "Authorization": f"OAuth {cfg.facebook_token}",
                    "offset": "0",
                    "file_size": str(video_path.stat().st_size),
                    "Content-Type": "application/octet-stream",
                    "User-Agent": USER_AGENT,
                },
                data=handle,
                timeout=(30, 900),
            )
        if upload.status_code not in (200, 201):
            log(f"AVERTISSEMENT : envoi Facebook refusé (HTTP {upload.status_code}).")
            return
        finish = requests.post(
            f"{FACEBOOK_GRAPH}/{cfg.facebook_page_id}/video_reels",
            data={
                "access_token": cfg.facebook_token,
                "upload_phase": "finish",
                "video_id": video_id,
                "video_state": "PUBLISHED",
                "description": str(facebook.get("description") or "")[:5000],
            },
            timeout=(15, 90),
        )
        if finish.status_code == 200:
            log("Cross-post Facebook Reel envoyé.")
        else:
            log(f"AVERTISSEMENT : publication Facebook refusée (HTTP {finish.status_code}).")
    except (requests.RequestException, ValueError) as exc:
        log(f"AVERTISSEMENT : cross-post Facebook ignoré ({type(exc).__name__}).")


# --------------------------------------------------------------------------- #
# Artefact GitHub (validation / dry-run)                                      #
# --------------------------------------------------------------------------- #

def download_artifact(cfg: Settings, run_id: str, destination_dir: Path) -> None:
    if not cfg.github_token or "/" not in cfg.github_repository:
        raise PipelineError(
            "GITHUB_TOKEN et GITHUB_REPOSITORY sont requis pour récupérer la vidéo en attente."
        )
    url = (
        f"{GITHUB_API}/repos/{cfg.github_repository}/actions/runs/{run_id}/artifacts?per_page=100"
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
        raise PipelineError(f"API GitHub injoignable pour récupérer l'artefact ({type(exc).__name__}).") from exc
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
            download_url, headers=headers, stream=True, timeout=(15, 180), allow_redirects=True
        ) as download:
            if download.status_code != 200:
                raise PipelineError(http_error("Téléchargement de l'artefact GitHub impossible", download))
            with zip_path.open("wb") as handle:
                for chunk in download.iter_content(chunk_size=262144):
                    if chunk:
                        handle.write(chunk)
    except requests.RequestException as exc:
        zip_path.unlink(missing_ok=True)
        raise PipelineError(f"Téléchargement de l'artefact GitHub interrompu ({type(exc).__name__}).") from exc
    except Exception:
        zip_path.unlink(missing_ok=True)
        raise

    destination_dir.mkdir(parents=True, exist_ok=True)
    found_video = False
    try:
        with zipfile.ZipFile(zip_path) as archive:
            for name in archive.namelist():
                if name.endswith("/"):
                    continue
                lower = name.lower()
                if lower.endswith("final.mp4"):
                    target_path = destination_dir / "final.mp4"
                    found_video = True
                elif lower.endswith("thumbnail.jpg"):
                    target_path = destination_dir / "thumbnail.jpg"
                elif "/posts/" in f"/{lower}" and lower.endswith((".jpg", ".jpeg", ".png")):
                    target_path = destination_dir / "posts" / Path(name).name
                else:
                    continue
                target_path.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(name) as source, target_path.open("wb") as target:
                    shutil.copyfileobj(source, target)
    except zipfile.BadZipFile as exc:
        raise PipelineError("L'artefact GitHub téléchargé est corrompu.") from exc
    finally:
        zip_path.unlink(missing_ok=True)

    if not found_video or not (destination_dir / "final.mp4").exists():
        raise PipelineError("L'artefact GitHub ne contient aucune vidéo MP4.")
    if (destination_dir / "final.mp4").stat().st_size < 10_000:
        raise PipelineError("La vidéo récupérée depuis GitHub est vide ou invalide.")
    log(f"Vidéo en attente récupérée depuis l'artefact du run {run_id}.")


# --------------------------------------------------------------------------- #
# Commandes                                                                   #
# --------------------------------------------------------------------------- #

def reset_workdir(work_dir: Path) -> None:
    work_dir.mkdir(parents=True, exist_ok=True)
    for name in (
        "final.mp4", "published.json", "error.txt", "artifact.zip", "voiceover.mp3",
        "subtitles.ass", "thumbnail.jpg", "thumbnail_base.jpg", "package.json",
    ):
        (work_dir / name).unlink(missing_ok=True)
    for folder in ("images", "posts"):
        shutil.rmtree(work_dir / folder, ignore_errors=True)


def write_error(cfg: Settings, message: str) -> None:
    try:
        cfg.work_dir.mkdir(parents=True, exist_ok=True)
        (cfg.work_dir / "error.txt").write_text(message.strip()[:4000], encoding="utf-8")
    except OSError:
        pass


def validate_job(job: dict[str, Any]) -> None:
    for key, label in (("title", "title"), ("description", "description")):
        value = job.get(key)
        if not isinstance(value, str) or not value.strip():
            raise PipelineError(f"Tâche incomplète : le champ « {label} » est manquant.")
    script = job.get("voiceoverScript") or job.get("voiceover_script")
    if not isinstance(script, str) or not script.strip():
        raise PipelineError("Tâche incomplète : le champ « voiceover_script » est manquant.")
    if job.get("format") not in ("vertical", "horizontal"):
        raise PipelineError("Tâche invalide : format vidéo inconnu.")
    if job.get("mode") not in ("auto", "approval"):
        raise PipelineError("Tâche invalide : mode de publication inconnu.")


def is_dry_run(cfg: Settings, job: dict[str, Any]) -> bool:
    return bool(job.get("dryRun") or job.get("dry_run") or cfg.force_dry_run)


def run_generate(cfg: Settings, job: dict[str, Any]) -> None:
    validate_job(job)
    status = str(job.get("status") or "")
    if status in ("published", "rejected"):
        log(f"Tâche déjà au statut « {status} » : aucun rendu nécessaire.")
        return
    if status == "blocked":
        log("Tâche déjà bloquée par le contrôle qualité : aucun rendu nécessaire.")
        return

    require_callback(cfg, "generating")
    result = render_video(cfg, job)

    log("Contrôle qualité technique de la vidéo rendue.")
    issues = technical_qa(
        float(result["target"]), str(result["format"]), result["final_path"],
        result["subtitles_path"], result["thumbnail_path"],
    )
    if issues:
        message = "Contrôle qualité technique bloquant : " + " | ".join(issues)
        log(message)
        write_error(cfg, message)
        write_github_output("awaiting_approval", "false")
        if not post_callback(cfg, "blocked", errorMessage=message[:4000]):
            raise BlockedError(message)
        return

    demo = is_dry_run(cfg, job) or job.get("mode") == "approval"
    if demo:
        write_github_output("awaiting_approval", "true")
        log(
            "Rendu terminé. L'artefact (vidéo, miniature, images, paquet) va être archivé 30 jours, "
            "puis la tâche sera marquée « en attente de validation »."
            + (" Mode simulation : aucune publication réelle." if is_dry_run(cfg, job) else "")
        )
        return

    require_callback(cfg, "uploading")
    access_token = get_access_token(cfg)
    video_id, url = upload_to_youtube(
        cfg, result["package"], result["final_path"], access_token,
        result["thumbnail_path"], {"duration": result["target"]},
    )
    platforms = result["package"].get("platforms") or ["youtube"]
    if "tiktok" in platforms:
        cross_post_tiktok(cfg, result["package"], result["final_path"])
    if "facebook" in platforms:
        cross_post_facebook(cfg, result["package"], result["final_path"])
    log(f"Distribution terminée : YouTube {video_id} ({url}).")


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
    if is_dry_run(cfg, job):
        raise PipelineError(
            "Mode simulation (dry-run) : la publication réelle est désactivée. "
            "Désactivez la simulation dans les réglages pour publier."
        )

    run_id = str(job.get("workflowRunId") or "").strip()
    if not re.fullmatch(r"\d{1,30}", run_id):
        raise PipelineError(
            "Identifiant du run de rendu introuvable : rejetez la tâche et relancez une génération."
        )

    download_artifact(cfg, run_id, cfg.work_dir)
    final_path = cfg.work_dir / "final.mp4"
    thumbnail_path = cfg.work_dir / "thumbnail.jpg"
    fmt = "horizontal" if str(job.get("format")) == "horizontal" else "vertical"
    raw_target = job.get("targetDurationSec") or job.get("target_duration_sec") or 60
    target = float(min(600, max(10, int(parse_float(raw_target) or 60))))
    info = validate_rendered_video(final_path, target, fmt)
    log(
        f"Vidéo approuvée validée : {info['width']}×{info['height']}, "
        f"{info['duration']:.1f} s, {info['size'] / 1048576:.1f} Mo."
    )

    require_callback(cfg, "uploading")
    access_token = get_access_token(cfg)
    package_path = cfg.work_dir / "package.json"
    package: dict[str, Any] = {}
    if package_path.exists():
        try:
            loaded = json.loads(package_path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                package = loaded
        except (OSError, ValueError):
            package = {}
    if not package:
        package = build_package(cfg, job, target, fmt, [])
    upload_to_youtube(cfg, package, final_path, access_token, thumbnail_path, info)
    platforms = package.get("platforms") or job.get("platforms") or ["youtube"]
    if "tiktok" in platforms:
        cross_post_tiktok(cfg, package, final_path)
    if "facebook" in platforms:
        cross_post_facebook(cfg, package, final_path)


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
    except BlockedError as exc:
        log(f"BLOQUÉ : {format_exception_message(exc)}")
        write_github_output("awaiting_approval", "false")
        raise SystemExit(0)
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
                log("La vidéo est déjà publiée sur YouTube : statut « published » renvoyé.")
                return

        error_path = cfg.work_dir / "error.txt"
        message = ""
        if error_path.exists():
            try:
                raw = error_path.read_text(encoding="utf-8", errors="replace").strip()
                message = re.sub(r"\s+", " ", raw)[:4000]
            except OSError:
                message = ""

        if not message:
            if cfg.github_repository and re.fullmatch(r"\d{1,30}", cfg.github_run_id):
                run_url = f"https://github.com/{cfg.github_repository}/actions/runs/{cfg.github_run_id}"
                message = (
                    "Le workflow GitHub Actions a échoué avant la fin du rendu. "
                    f"Consultez le détail du run : {run_url}"
                )
            else:
                message = "Le workflow GitHub Actions a échoué avant la fin du rendu."

        if message.startswith("Contrôle qualité") or message.startswith("Synthèse vocale"):
            pass
        post_callback(cfg, "failed", errorMessage=message[:4000])
        log("Échec signalé à AutoCM.")
    except Exception as exc:  # noqa: BLE001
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
        cfg = load_settings()
        if command == "run":
            cmd_run(cfg)
        elif command == "finalize-approval":
            cmd_finalize_approval(cfg)
        else:
            cmd_report_failure(cfg)
        return 0
    except SystemExit as exc:
        return int(exc.code or 0)
    except Exception as exc:  # noqa: BLE001
        message = format_exception_message(exc)
        print(f"[AutoCM] ERREUR : {message}", file=sys.stderr, flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
