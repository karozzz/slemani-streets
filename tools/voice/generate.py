#!/usr/bin/env python3
"""Offline Sorani (ckb) voice clip generator for Slemani Streets.

Reads the plan written by `npm run voice:plan`, synthesises every missing or
changed line with a VITS model, shapes it per voice with WORLD, normalises the
loudness, encodes it as Opus in an OGG container and maintains the manifest the
game loads at runtime. See docs/sweep/voice.md for the contract.

The dry run uses only the standard library. Heavy imports (numpy, torch,
transformers, pyworld, pyloudnorm, soundfile) happen lazily inside the
synthesis path.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import ssl
import subprocess
import sys
import urllib.error
import urllib.request
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    import numpy as np
    from numpy.typing import NDArray

    Audio = NDArray[np.float64]
else:
    Audio = Any

REPO_ROOT = Path(__file__).resolve().parents[2]
MANIFEST_NAME = "manifest.json"
# Bump together with PIPELINE_VERSION in src/engine/audio/voiceLines.ts when the DSP chain changes.
PROCESSING_VERSION = 1
# Generated clips may only be written under (and stale ones deleted from) this directory.
OUT_ROOT = REPO_ROOT / "public" / "voice"
CLIP_NAME_PATTERN = re.compile(r"^[0-9a-f]{16}\.ogg$")
MODEL_ID_PATTERN = re.compile(r"^(mms-tts-)?ckb(-script_arabic)?$", re.IGNORECASE)
# Language codes of the other Kurdish varieties; never allowed anywhere in the model id.
OTHER_KURDISH_CODES = frozenset({"kmr", "kur", "ku", "sdh", "lki", "zza", "diq", "hac"})
MMS_LIST_URL = "https://dl.fbaipublicfiles.com/mms/tts/all-tts-languages.html"
MMS_PREFIX = "facebook/mms-tts-"
MMS_NO_CKB_MESSAGE = "Meta MMS-TTS has no Sorani (ckb) model — not substituting another dialect"

EXIT_OK = 0
EXIT_FAILURE = 1
EXIT_BAD_PLAN = 2
EXIT_NO_CKB = 3
EXIT_UNREACHABLE = 4
EXIT_MISSING_DEPENDENCY = 5

TARGET_LUFS = -16.0
PEAK_CEILING_DB = -1.0
TRIM_THRESHOLD_DB = -45.0
TRIM_PAD_S = 0.08
FRAME_S = 0.02
HOP_S = 0.01
MIN_LOUDNESS_BLOCK_S = 0.5
OUTPUT_RATE = 48000
SYNTH_SEED = 20261011
SECONDS_PER_CHAR = 0.075
SEC_PER_CHAR_RANGE = (0.03, 0.25)
CLIP_FRACTION_LIMIT = 0.0001
MAX_INTERNAL_SILENCE_S = 1.2
PAYLOAD_WARN_BYTES = 15 * 1024 * 1024
HASH_PATTERN = re.compile(r"^[0-9a-f]{16}$")


class GeneratorError(Exception):
    """A failure with a specific process exit code."""

    def __init__(self, message: str, code: int = EXIT_FAILURE) -> None:
        super().__init__(message)
        self.code = code


class PlanError(GeneratorError):
    def __init__(self, message: str) -> None:
        super().__init__(message, EXIT_BAD_PLAN)


@dataclass(frozen=True)
class Settings:
    semitones: float
    tempo: float
    formant: float
    gain_db: float

    @property
    def needs_world(self) -> bool:
        return self.semitones != 0 or self.formant != 1 or self.tempo != 1


@dataclass(frozen=True)
class Entry:
    key: str
    voice: str
    text: str
    settings: Settings
    hash: str
    file: str


@dataclass(frozen=True)
class Plan:
    model: str
    lang: str
    pipeline_version: int
    out_dir: Path
    entries: tuple[Entry, ...]


@dataclass(frozen=True)
class Decision:
    entry: Entry
    action: str  # "generate" or "keep"
    reason: str


@dataclass(frozen=True)
class Clip:
    file: str
    hash: str
    duration: float


Manifest = dict[str, dict[str, Clip]]


@dataclass
class Report:
    rows: list[tuple[str, str, float, int]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


# --------------------------------------------------------------------------
# Plan loading and validation
# --------------------------------------------------------------------------


def model_is_ckb(model: str) -> bool:
    """True when the model id names a Sorani (ckb) model and no other Kurdish variety."""
    segments = [seg for seg in re.split(r"[/\\_-]+", model.lower()) if seg]
    if any(seg in OTHER_KURDISH_CODES for seg in segments):
        return False
    last = model.replace("\\", "/").rsplit("/", 1)[-1]
    return MODEL_ID_PATTERN.match(last) is not None


def _require(cond: bool, message: str) -> None:
    if not cond:
        raise PlanError(message)


def _number(value: object, label: str) -> float:
    _require(
        isinstance(value, (int, float)) and not isinstance(value, bool),
        f"{label} must be a number",
    )
    assert isinstance(value, (int, float))
    return float(value)


def parse_plan(raw: object, base_dir: Path = REPO_ROOT) -> Plan:
    _require(isinstance(raw, dict), "plan must be a JSON object")
    assert isinstance(raw, dict)
    model = raw.get("model")
    _require(isinstance(model, str) and model != "", "plan.model must be a non-empty string")
    assert isinstance(model, str)
    lang = raw.get("lang")
    _require(lang == "ckb", f"plan.lang must be 'ckb' (Sorani), got {lang!r}; no other dialect is allowed")
    _require(
        model_is_ckb(model),
        f"model {model!r} does not name a Sorani (ckb) model; refusing to substitute another dialect",
    )
    version = raw.get("pipelineVersion")
    _require(isinstance(version, int) and not isinstance(version, bool), "plan.pipelineVersion must be an integer")
    assert isinstance(version, int)
    out_dir_raw = raw.get("outDir")
    _require(isinstance(out_dir_raw, str) and out_dir_raw != "", "plan.outDir must be a non-empty string")
    assert isinstance(out_dir_raw, str)
    out_dir = Path(out_dir_raw)
    if not out_dir.is_absolute():
        out_dir = base_dir / out_dir
    out_dir = out_dir.resolve()
    root = OUT_ROOT.resolve()
    _require(
        out_dir == root or root in out_dir.parents,
        f"plan.outDir {out_dir} must be inside {root}; refusing to write or delete elsewhere",
    )
    raw_entries = raw.get("entries")
    _require(isinstance(raw_entries, list), "plan.entries must be an array")
    assert isinstance(raw_entries, list)

    entries: list[Entry] = []
    seen: set[tuple[str, str]] = set()
    for index, item in enumerate(raw_entries):
        label = f"entries[{index}]"
        _require(isinstance(item, dict), f"{label} must be an object")
        assert isinstance(item, dict)
        for name in ("key", "voice", "text", "hash", "file"):
            _require(isinstance(item.get(name), str) and item[name] != "", f"{label}.{name} must be a non-empty string")
        _require(HASH_PATTERN.match(item["hash"]) is not None, f"{label}.hash must be 16 lowercase hex characters")
        _require(
            item["file"] == f"{item['hash']}.ogg",
            f"{label}.file must be '<hash>.ogg'",
        )
        raw_settings = item.get("settings")
        _require(isinstance(raw_settings, dict), f"{label}.settings must be an object")
        assert isinstance(raw_settings, dict)
        settings = Settings(
            semitones=_number(raw_settings.get("semitones"), f"{label}.settings.semitones"),
            tempo=_number(raw_settings.get("tempo"), f"{label}.settings.tempo"),
            formant=_number(raw_settings.get("formant"), f"{label}.settings.formant"),
            gain_db=_number(raw_settings.get("gainDb"), f"{label}.settings.gainDb"),
        )
        _require(settings.tempo > 0 and settings.formant > 0, f"{label}.settings tempo and formant must be positive")
        pair = (item["key"], item["voice"])
        _require(pair not in seen, f"{label} duplicates {pair[0]} / {pair[1]}")
        seen.add(pair)
        entries.append(
            Entry(
                key=item["key"],
                voice=item["voice"],
                text=item["text"],
                settings=settings,
                hash=item["hash"],
                file=item["file"],
            )
        )
    _require(
        version == PROCESSING_VERSION,
        f"plan.pipelineVersion {version} does not match this generator's PROCESSING_VERSION {PROCESSING_VERSION}; "
        "regenerate the plan or update generate.py together with voiceLines.ts",
    )
    return Plan(model=model, lang="ckb", pipeline_version=version, out_dir=out_dir, entries=tuple(entries))


def load_plan(path: Path) -> Plan:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise PlanError(f"plan not found: {path} (run `npm run voice:plan` first)") from None
    except json.JSONDecodeError as exc:
        raise PlanError(f"plan is not valid JSON: {exc}") from None
    return parse_plan(raw)


# --------------------------------------------------------------------------
# Official model list check
# --------------------------------------------------------------------------


def fetch_mms_language_list(url: str = MMS_LIST_URL, timeout: float = 30.0) -> str:
    """Download the official MMS-TTS language list (honours proxy and CA bundle env vars)."""
    context = ssl.create_default_context()
    bundle = os.environ.get("REQUESTS_CA_BUNDLE") or os.environ.get("SSL_CERT_FILE")
    if bundle:
        context.load_verify_locations(cafile=bundle)
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler(urllib.request.getproxies()),
        urllib.request.HTTPSHandler(context=context),
    )
    try:
        with opener.open(url, timeout=timeout) as response:
            return response.read().decode("utf-8", errors="replace")
    except (urllib.error.URLError, OSError, TimeoutError) as exc:
        raise GeneratorError(
            f"cannot reach dl.fbaipublicfiles.com to verify the official MMS-TTS language list ({exc}); "
            "allow that host and retry",
            EXIT_UNREACHABLE,
        ) from None


def list_contains_ckb(html: str) -> bool:
    """True when a row of the "ISO code | Language name" table has exactly `ckb` as its ISO code."""
    for row in re.findall(r"<tr\b.*?</tr>", html, re.IGNORECASE | re.DOTALL):
        cells = re.findall(r"<t[dh]\b[^>]*>(.*?)</t[dh]>", row, re.IGNORECASE | re.DOTALL)
        if cells and re.sub(r"<[^>]+>", "", cells[0]).strip().lower() == "ckb":
            return True
    for line in html.splitlines():
        first = re.split(r"[|\t]", line.strip().strip("|"), maxsplit=1)[0]
        if "<" not in line and first.strip().lower() == "ckb":
            return True
    return False


def verify_model_is_official(model: str, fetch: Callable[[], str] = fetch_mms_language_list) -> None:
    if not model.startswith(MMS_PREFIX):
        return
    if not list_contains_ckb(fetch()):
        raise GeneratorError(MMS_NO_CKB_MESSAGE, EXIT_NO_CKB)


# --------------------------------------------------------------------------
# Manifest and incremental decisions
# --------------------------------------------------------------------------


def read_manifest(out_dir: Path) -> Manifest:
    path = out_dir / MANIFEST_NAME
    if not path.exists():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        clips = raw["clips"]
        return {
            key: {
                voice: Clip(file=str(c["file"]), hash=str(c["hash"]), duration=float(c["duration"]))
                for voice, c in voices.items()
            }
            for key, voices in clips.items()
        }
    except (json.JSONDecodeError, KeyError, TypeError, ValueError, AttributeError):
        print(f"warning: {path} is unreadable; treating every clip as missing", file=sys.stderr)
        return {}


def manifest_text(plan: Plan, manifest: Manifest) -> str:
    document = {
        "version": plan.pipeline_version,
        "model": plan.model,
        "lang": plan.lang,
        "clips": {
            key: {
                voice: {"file": clip.file, "hash": clip.hash, "duration": round(clip.duration, 2)}
                for voice, clip in voices.items()
            }
            for key, voices in manifest.items()
        },
    }
    return json.dumps(document, sort_keys=True, indent=1, ensure_ascii=False) + "\n"


def write_manifest(plan: Plan, manifest: Manifest) -> None:
    plan.out_dir.mkdir(parents=True, exist_ok=True)
    target = plan.out_dir / MANIFEST_NAME
    temp = plan.out_dir / (MANIFEST_NAME + ".tmp")
    temp.write_text(manifest_text(plan, manifest), encoding="utf-8")
    os.replace(temp, target)


def decide(plan: Plan, old: Manifest, force: bool, only: str | None) -> list[Decision]:
    decisions: list[Decision] = []
    for entry in plan.entries:
        if only is not None and not entry.key.startswith(only):
            continue
        existing = old.get(entry.key, {}).get(entry.voice)
        present = (plan.out_dir / entry.file).is_file()
        if force:
            decisions.append(Decision(entry, "generate", "forced"))
        elif existing is None:
            decisions.append(Decision(entry, "generate", "new"))
        elif existing.hash != entry.hash:
            decisions.append(Decision(entry, "generate", "changed"))
        elif not present:
            decisions.append(Decision(entry, "generate", "file missing"))
        else:
            decisions.append(Decision(entry, "keep", "up to date"))
    return decisions


def carried_over(plan: Plan, old: Manifest, only: str | None) -> Manifest:
    """Manifest records that survive a run unchanged: plan entries outside the --only filter."""
    carried: Manifest = {}
    if only is None:
        return carried
    for entry in plan.entries:
        if entry.key.startswith(only):
            continue
        clip = old.get(entry.key, {}).get(entry.voice)
        if clip is not None and (plan.out_dir / clip.file).is_file():
            carried.setdefault(entry.key, {})[entry.voice] = clip
    return carried


def referenced_files(manifest: Manifest) -> set[str]:
    return {clip.file for voices in manifest.values() for clip in voices.values()}


def stale_files(plan: Plan, manifest: Manifest) -> list[Path]:
    if not plan.out_dir.is_dir():
        return []
    keep = referenced_files(manifest)
    return sorted(
        p
        for p in plan.out_dir.iterdir()
        if p.is_file() and CLIP_NAME_PATTERN.match(p.name) is not None and p.name not in keep
    )


def parse_bitrate(value: str) -> int:
    match = re.fullmatch(r"(\d+(?:\.\d+)?)([kKmM]?)", value.strip())
    if match is None:
        raise GeneratorError(f"invalid --bitrate {value!r}; use e.g. 40k", EXIT_BAD_PLAN)
    scale = {"": 1, "k": 1000, "m": 1_000_000}[match.group(2).lower()]
    return int(float(match.group(1)) * scale)


def estimated_bytes(chars: int, bitrate_bps: int) -> int:
    return int(chars * SECONDS_PER_CHAR * bitrate_bps / 8)


def build_new_manifest(plan: Plan, old: Manifest, decisions: Sequence[Decision], only: str | None) -> Manifest:
    manifest = carried_over(plan, old, only)
    for decision in decisions:
        if decision.action == "keep":
            manifest.setdefault(decision.entry.key, {})[decision.entry.voice] = old[decision.entry.key][
                decision.entry.voice
            ]
    return manifest


def dry_run(plan: Plan, old: Manifest, decisions: Sequence[Decision], only: str | None, bitrate_bps: int) -> None:
    print(f"model: {plan.model}  lang: {plan.lang}  pipeline v{plan.pipeline_version}")
    print(f"outDir: {plan.out_dir}")
    print(f"{'key':44} {'voice':14} {'hash':16} {'chars':>5}  action")
    gen_chars = 0
    generate_count = keep_count = 0
    for decision in decisions:
        entry = decision.entry
        chars = len(entry.text)
        print(f"{entry.key:44} {entry.voice:14} {entry.hash:16} {chars:5d}  {decision.action} ({decision.reason})")
        if decision.action == "generate":
            generate_count += 1
            gen_chars += chars
        else:
            keep_count += 1
    manifest = build_new_manifest(plan, old, decisions, only)
    pending = {(d.entry.key, d.entry.voice): d.entry.file for d in decisions if d.action == "generate"}
    for key, voice in pending:
        manifest.setdefault(key, {})[voice] = Clip(pending[(key, voice)], "", 0.0)
    deletions = stale_files(plan, manifest)
    print("files to delete:" + (" none" if not deletions else ""))
    for path in deletions:
        print(f"  {path}")
    total_chars = sum(len(d.entry.text) for d in decisions)
    print(
        f"totals: {len(decisions)} entries, {generate_count} to generate, {keep_count} kept, "
        f"{len(deletions)} to delete"
    )
    print(
        f"estimated payload: {estimated_bytes(total_chars, bitrate_bps) / 1024:.0f} KiB total, "
        f"{estimated_bytes(gen_chars, bitrate_bps) / 1024:.0f} KiB newly generated "
        f"(at {bitrate_bps // 1000} kbps)"
    )


# --------------------------------------------------------------------------
# Signal processing (lazy heavy imports)
# --------------------------------------------------------------------------


def _np() -> Any:
    try:
        import numpy

        return numpy
    except ImportError:
        raise GeneratorError("numpy is not installed; see tools/voice/README.md", EXIT_MISSING_DEPENDENCY) from None


def _frame_rms_db(audio: Audio, sample_rate: int) -> Audio:
    np = _np()
    frame = max(1, int(FRAME_S * sample_rate))
    hop = max(1, int(HOP_S * sample_rate))
    if len(audio) < frame:
        padded = np.pad(audio, (0, frame - len(audio)))
    else:
        padded = audio
    count = 1 + (len(padded) - frame) // hop
    squared = padded.astype(np.float64) ** 2
    csum = np.concatenate(([0.0], np.cumsum(squared)))
    starts = np.arange(count) * hop
    energy = (csum[starts + frame] - csum[starts]) / frame
    return 10.0 * np.log10(np.maximum(energy, 1e-12))


def trim_silence(audio: Audio, sample_rate: int) -> Audio:
    np = _np()
    levels = _frame_rms_db(audio, sample_rate)
    loud = np.nonzero(levels > TRIM_THRESHOLD_DB)[0]
    if loud.size == 0:
        raise GeneratorError("clip is silent after synthesis")
    hop = max(1, int(HOP_S * sample_rate))
    frame = max(1, int(FRAME_S * sample_rate))
    pad = int(TRIM_PAD_S * sample_rate)
    start = max(0, int(loud[0]) * hop - pad)
    end = min(len(audio), int(loud[-1]) * hop + frame + pad)
    return audio[start:end]


def world_transform(audio: Audio, sample_rate: int, settings: Settings) -> Audio:
    """Pitch shift, formant (spectral envelope) warp and time scale using WORLD."""
    if not settings.needs_world:
        return audio
    np = _np()
    try:
        import pyworld
    except ImportError as exc:
        raise GeneratorError(f"pyworld is unavailable ({exc}); see tools/voice/README.md", EXIT_MISSING_DEPENDENCY) from None

    x = np.ascontiguousarray(audio, dtype=np.float64)
    f0, t = pyworld.harvest(x, sample_rate)
    sp = pyworld.cheaptrick(x, f0, t, sample_rate)
    ap = pyworld.d4c(x, f0, t, sample_rate)

    f0 = f0 * (2.0 ** (settings.semitones / 12.0))

    if settings.formant != 1:
        bins = sp.shape[1]
        source = np.clip(np.arange(bins) / settings.formant, 0, bins - 1)
        lo = np.floor(source).astype(int)
        hi = np.minimum(lo + 1, bins - 1)
        frac = source - lo
        sp = sp[:, lo] * (1 - frac) + sp[:, hi] * frac

    if settings.tempo != 1:
        frames = len(f0)
        target = max(2, int(round(frames / settings.tempo)))
        position = np.linspace(0, frames - 1, target)
        lo = np.floor(position).astype(int)
        hi = np.minimum(lo + 1, frames - 1)
        frac = (position - lo)[:, None]
        nearest = np.rint(position).astype(int)
        f0 = f0[nearest]
        sp = sp[lo] * (1 - frac) + sp[hi] * frac
        ap = ap[lo] * (1 - frac) + ap[hi] * frac

    frame_period = (t[1] - t[0]) * 1000.0 if len(t) > 1 else 5.0
    out = pyworld.synthesize(
        np.ascontiguousarray(f0),
        np.ascontiguousarray(sp),
        np.ascontiguousarray(ap),
        sample_rate,
        frame_period,
    )
    return np.asarray(out, dtype=np.float64)


def measure_lufs(audio: Audio, sample_rate: int) -> float:
    np = _np()
    try:
        import pyloudnorm
    except ImportError:
        raise GeneratorError("pyloudnorm is not installed; see tools/voice/README.md", EXIT_MISSING_DEPENDENCY) from None
    meter = pyloudnorm.Meter(sample_rate)
    needed = int(MIN_LOUDNESS_BLOCK_S * sample_rate)
    measured = audio
    if len(measured) < needed:
        repeats = -(-needed // max(1, len(measured)))
        measured = np.tile(measured, repeats)
    return float(meter.integrated_loudness(measured))


def normalise_loudness(audio: Audio, sample_rate: int, gain_db: float) -> Audio:
    np = _np()
    loudness = measure_lufs(audio, sample_rate)
    if not np.isfinite(loudness):
        raise GeneratorError("cannot measure loudness of an empty or silent clip")
    scaled = audio * (10.0 ** ((TARGET_LUFS - loudness + gain_db) / 20.0))
    ceiling = 10.0 ** (PEAK_CEILING_DB / 20.0)
    peak = float(np.max(np.abs(scaled)))
    if peak > ceiling:
        scaled = scaled * (ceiling / peak)
    return scaled


def quality_issues(audio: Audio, final: Audio, sample_rate: int, chars: int) -> list[str]:
    """Sanity checks. `audio` is the pre-normalisation signal, `final` the processed one."""
    np = _np()
    issues: list[str] = []
    seconds = len(final) / sample_rate
    per_char = seconds / max(1, chars)
    low, high = SEC_PER_CHAR_RANGE
    if not low <= per_char <= high:
        issues.append(f"duration {seconds:.2f}s for {chars} chars is {per_char:.3f} s/char (expected {low}-{high})")
    clipped = float(np.mean(np.abs(audio) >= 0.999)) if len(audio) else 0.0
    if clipped >= CLIP_FRACTION_LIMIT:
        issues.append(f"{clipped * 100:.3f}% of samples are clipped")
    quiet = _frame_rms_db(final, sample_rate) <= TRIM_THRESHOLD_DB
    longest = run = 0
    for flag in quiet:
        run = run + 1 if flag else 0
        longest = max(longest, run)
    silence_s = longest * HOP_S
    if silence_s > MAX_INTERNAL_SILENCE_S:
        issues.append(f"internal silence of {silence_s:.2f}s")
    return issues


def process_clip(audio: Audio, sample_rate: int, settings: Settings) -> tuple[Audio, Audio]:
    """Run the full chain. Returns (shaped signal before normalisation, final signal)."""
    shaped = world_transform(audio, sample_rate, settings)
    trimmed = trim_silence(shaped, sample_rate)
    return shaped, normalise_loudness(trimmed, sample_rate, settings.gain_db)


def find_ffmpeg() -> str:
    path = shutil.which("ffmpeg")
    if path is None:
        raise GeneratorError("ffmpeg not found on PATH (needed for libopus encoding)", EXIT_MISSING_DEPENDENCY)
    return path


def encode_opus(audio: Audio, sample_rate: int, target: Path, bitrate: str) -> None:
    np = _np()
    data = np.asarray(audio, dtype="<f4").tobytes()
    command = [
        find_ffmpeg(),
        "-v", "error",
        "-y",
        "-f", "f32le",
        "-ar", str(sample_rate),
        "-ac", "1",
        "-i", "-",
        "-ar", str(OUTPUT_RATE),
        "-ac", "1",
        "-c:a", "libopus",
        "-b:a", bitrate,
        "-application", "voip",
        str(target),
    ]
    result = subprocess.run(command, input=data, capture_output=True, check=False)
    if result.returncode != 0:
        raise GeneratorError(f"ffmpeg failed: {result.stderr.decode('utf-8', errors='replace').strip()}")


# --------------------------------------------------------------------------
# Synthesis
# --------------------------------------------------------------------------

SynthFn = Callable[[str], tuple[Audio, int]]


def make_vits_synth(model_ref: str) -> SynthFn:
    """Build a VITS synthesiser. Heavy imports happen here, never at module import."""
    try:
        import torch
        from transformers import AutoTokenizer, VitsModel
    except ImportError as exc:
        raise GeneratorError(
            f"missing dependency ({exc}); install tools/voice/requirements.txt (see README for the CPU torch wheel)",
            EXIT_MISSING_DEPENDENCY,
        ) from None

    try:
        tokenizer = AutoTokenizer.from_pretrained(model_ref)
        model = VitsModel.from_pretrained(model_ref)
    except (OSError, ValueError, ImportError) as exc:
        raise GeneratorError(
            f"cannot load model {model_ref!r} ({exc}); check the model id or --model-dir and the Hugging Face "
            "hosts (huggingface.co, cdn-lfs.huggingface.co, *.hf.co)",
            EXIT_UNREACHABLE,
        ) from None
    model.eval()
    sample_rate = int(model.config.sampling_rate)

    def synth(text: str) -> tuple[Audio, int]:
        torch.manual_seed(SYNTH_SEED)
        inputs = tokenizer(text, return_tensors="pt")
        with torch.no_grad():
            waveform = model(**inputs).waveform[0]
        return waveform.cpu().numpy().astype("float64"), sample_rate

    return synth


# --------------------------------------------------------------------------
# Orchestration
# --------------------------------------------------------------------------


def generate(
    plan: Plan,
    decisions: Sequence[Decision],
    old: Manifest,
    only: str | None,
    bitrate: str,
    strict: bool,
    synth: SynthFn,
) -> Report:
    report = Report()
    manifest = build_new_manifest(plan, old, decisions, only)
    plan.out_dir.mkdir(parents=True, exist_ok=True)
    base_cache: dict[str, tuple[Audio, int]] = {}
    done_by_hash: dict[str, Clip] = {}

    for decision in decisions:
        entry = decision.entry
        if decision.action == "keep":
            clip = manifest[entry.key][entry.voice]
            report.rows.append((entry.key, entry.voice, clip.duration, (plan.out_dir / clip.file).stat().st_size))
            continue

        clip = done_by_hash.get(entry.hash)
        if clip is None:
            if entry.text not in base_cache:
                base_cache[entry.text] = synth(entry.text)
            raw, rate = base_cache[entry.text]
            shaped, final = process_clip(raw, rate, entry.settings)
            issues = quality_issues(shaped, final, rate, len(entry.text))
            for issue in issues:
                message = f"{entry.key} [{entry.voice}]: {issue}"
                if strict:
                    raise GeneratorError(f"quality check failed: {message}")
                report.warnings.append(message)
            target = plan.out_dir / entry.file
            encode_opus(final, rate, target, bitrate)
            clip = Clip(entry.file, entry.hash, round(len(final) / rate, 2))
            done_by_hash[entry.hash] = clip
        manifest.setdefault(entry.key, {})[entry.voice] = clip
        write_manifest(plan, manifest)
        report.rows.append((entry.key, entry.voice, clip.duration, (plan.out_dir / clip.file).stat().st_size))

    write_manifest(plan, manifest)
    for path in stale_files(plan, manifest):
        path.unlink()
    return report


def print_report(report: Report) -> None:
    print(f"{'key':44} {'voice':14} {'sec':>6} {'bytes':>8}")
    total = 0
    for key, voice, duration, size in report.rows:
        print(f"{key:44} {voice:14} {duration:6.2f} {size:8d}")
        total += size
    for warning in report.warnings:
        print(f"warning: {warning}", file=sys.stderr)
    print(f"total payload: {total} bytes ({total / 1024 / 1024:.2f} MiB) in {len(report.rows)} clips")
    if total > PAYLOAD_WARN_BYTES:
        print("warning: payload exceeds 15 MB", file=sys.stderr)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Generate Sorani (ckb) voice clips from a voice plan.")
    parser.add_argument("--plan", required=True, type=Path, help="plan JSON written by `npm run voice:plan`")
    parser.add_argument("--dry-run", action="store_true", help="list actions and sizes using only the stdlib")
    parser.add_argument("--force", action="store_true", help="regenerate every clip even if its hash matches")
    parser.add_argument("--only", metavar="KEY_PREFIX", help="only process line keys starting with this prefix")
    parser.add_argument("--model-dir", type=Path, help="local checkpoint directory used instead of downloading the model")
    parser.add_argument("--bitrate", default="40k", help="Opus bitrate (default 40k)")
    parser.add_argument("--strict", action="store_true", help="treat quality-check warnings as errors")
    return parser


def run(
    argv: Sequence[str] | None = None,
    synth_factory: Callable[[str], SynthFn] = make_vits_synth,
    fetch_list: Callable[[], str] = fetch_mms_language_list,
) -> int:
    args = build_parser().parse_args(argv)
    try:
        plan = load_plan(args.plan)
        bitrate_bps = parse_bitrate(args.bitrate)
        old = read_manifest(plan.out_dir)
        decisions = decide(plan, old, args.force, args.only)
        if args.dry_run:
            dry_run(plan, old, decisions, args.only, bitrate_bps)
            return EXIT_OK
        todo = [d for d in decisions if d.action == "generate"]
        if todo:
            verify_model_is_official(plan.model, fetch_list)
            find_ffmpeg()
            model_ref = str(args.model_dir) if args.model_dir is not None else plan.model
            synth = synth_factory(model_ref)
        else:
            synth = _unused_synth
        report = generate(plan, decisions, old, args.only, args.bitrate, args.strict, synth)
        print_report(report)
        return EXIT_OK
    except GeneratorError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return exc.code


def _unused_synth(text: str) -> tuple[Audio, int]:
    raise GeneratorError("synthesis requested although every clip is up to date")


def main() -> None:
    sys.exit(run())


if __name__ == "__main__":
    main()
