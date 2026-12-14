"""Unit tests for generate.py. Run: python3 -m unittest tools/voice/test_generate.py"""

from __future__ import annotations

import contextlib
import importlib
import io
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import generate as g  # noqa: E402



def _importable(name: str) -> bool:
    try:
        importlib.import_module(name)
    except ImportError:
        return False
    return True


HAVE_CHAIN = all(_importable(m) for m in ("numpy", "pyworld", "pyloudnorm", "soundfile"))
HAVE_FFMPEG = shutil.which("ffmpeg") is not None
RATE = 16000
F0 = 120.0

NEUTRAL = {"semitones": 0, "tempo": 1, "formant": 1, "gainDb": 0}


def plan_json(out_dir: str, entries: list[dict], model: str = "razhan/mms-tts-ckb", lang: str = "ckb") -> dict:
    return {"model": model, "lang": lang, "pipelineVersion": 1, "outDir": out_dir, "entries": entries}


def entry(key: str, voice: str, hash_: str, text: str = "x" * 20, settings: dict | None = None) -> dict:
    return {
        "key": key,
        "voice": voice,
        "text": text,
        "settings": settings or NEUTRAL,
        "hash": hash_,
        "file": f"{hash_}.ogg",
    }


def run_quiet(argv: list[str], **kwargs) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = g.run(argv, **kwargs)
    return code, out.getvalue(), err.getvalue()


class TempDirCase(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        self.out = self.root / "out"
        self.out.mkdir()
        original = g.OUT_ROOT
        g.OUT_ROOT = self.root
        self.addCleanup(setattr, g, "OUT_ROOT", original)

    def write_plan(self, data: dict) -> Path:
        path = self.root / "plan.json"
        path.write_text(json.dumps(data), encoding="utf-8")
        return path


class PlanValidation(TempDirCase):
    def test_rejects_kmr_model(self) -> None:
        with self.assertRaises(g.PlanError):
            g.parse_plan(plan_json(str(self.out), [], model="facebook/mms-tts-kmr-script_latin"))

    def test_rejects_wrong_lang(self) -> None:
        with self.assertRaises(g.PlanError):
            g.parse_plan(plan_json(str(self.out), [], lang="kmr"))

    def test_model_id_guard(self) -> None:
        for refused in (
            "x/ckb-kmr",
            "kmr/ckb",
            "facebook/mms-tts-kmr-ckb-transfer",
            "facebook/mms-tts-ckb_kmr",
            "facebook/mms-tts-kmr-script_arabic",
            "someone/mms-tts-ckbx",
        ):
            self.assertFalse(g.model_is_ckb(refused), refused)
            with self.assertRaises(g.PlanError):
                g.parse_plan(plan_json(str(self.out), [], model=refused))
        for accepted in ("facebook/mms-tts-ckb", "razhan/mms-tts-ckb"):
            self.assertTrue(g.model_is_ckb(accepted), accepted)

    def test_pipeline_version_mismatch_exits_two(self) -> None:
        data = plan_json(str(self.out), [])
        data["pipelineVersion"] = g.PROCESSING_VERSION + 1
        path = self.write_plan(data)
        code, _, err = run_quiet(["--plan", str(path), "--dry-run"])
        self.assertEqual(code, 2)
        self.assertIn("PROCESSING_VERSION", err)

    def test_out_dir_must_be_inside_public_voice(self) -> None:
        g.OUT_ROOT = self.root / "allowed"
        path = self.write_plan(plan_json(str(self.out), []))
        code, _, err = run_quiet(["--plan", str(path), "--dry-run"])
        self.assertEqual(code, 2)
        self.assertIn("must be inside", err)
        inside = self.root / "allowed" / "ckb"
        inside.mkdir(parents=True)
        self.assertEqual(g.parse_plan(plan_json(str(inside), [])).out_dir, inside.resolve())
        sneaky = self.root / "allowed" / ".." / "out"
        with self.assertRaises(g.PlanError):
            g.parse_plan(plan_json(str(sneaky), []))

    def test_rejects_bad_entry(self) -> None:
        with self.assertRaises(g.PlanError):
            g.parse_plan(plan_json(str(self.out), [entry("a", "v", "nothex")]))

    def test_cli_exit_code_two(self) -> None:
        path = self.write_plan(plan_json(str(self.out), [], lang="kmr"))
        code, _, err = run_quiet(["--plan", str(path), "--dry-run"])
        self.assertEqual(code, 2)
        self.assertIn("ckb", err)

    def test_official_list_without_ckb_exits_three(self) -> None:
        path = self.write_plan(plan_json(str(self.out), [entry("a", "v", "0" * 16)], model="facebook/mms-tts-ckb"))
        code, _, err = run_quiet(["--plan", str(path)], fetch_list=lambda: "<tr><td>kmr-script_latin</td><td>Kurdish</td></tr>")
        self.assertEqual(code, 3)
        self.assertIn("not substituting another dialect", err)

    def test_official_list_with_ckb_passes(self) -> None:
        g.verify_model_is_official("facebook/mms-tts-ckb", lambda: ROW_CKB)
        g.verify_model_is_official("razhan/mms-tts-ckb", lambda: self.fail("must not fetch"))


ROW_CKB = "<table><tr><th>ISO code</th><th>Language name</th></tr><tr><td> ckb </td><td>Kurdish, Central</td></tr></table>"


class OfficialList(unittest.TestCase):
    def test_exact_iso_cell_required(self) -> None:
        self.assertTrue(g.list_contains_ckb(ROW_CKB))
        self.assertTrue(g.list_contains_ckb("ISO code | Language name\nckb | Kurdish, Central\n"))
        self.assertFalse(g.list_contains_ckb("<tr><td>kmr-script_latin</td><td>Kurdish, Northern ckb asr only</td></tr>"))
        self.assertFalse(g.list_contains_ckb("<tr><td>ckb-asr</td><td>x</td></tr>"))
        self.assertFalse(g.list_contains_ckb("<tr><td>kmr</td><td>ckb</td></tr>"))
        self.assertFalse(g.list_contains_ckb("<p>ckb is not listed</p>"))

    def test_list_only_fetched_when_generating(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            original = g.OUT_ROOT
            g.OUT_ROOT = Path(tmp)
            try:
                out = Path(tmp) / "o"
                out.mkdir()
                h = "a" * 16
                (out / f"{h}.ogg").write_bytes(b"x")
                manifest = {"clips": {"k": {"v": {"file": f"{h}.ogg", "hash": h, "duration": 1}}}}
                (out / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
                plan = Path(tmp) / "plan.json"
                plan.write_text(json.dumps(plan_json(str(out), [entry("k", "v", h)], model="facebook/mms-tts-ckb")))
                code, _, _ = run_quiet(["--plan", str(plan)], fetch_list=lambda: self.fail("must not fetch"))
                self.assertEqual(code, 0)
            finally:
                g.OUT_ROOT = original


@unittest.skipUnless(_importable("torch") and _importable("transformers"), "torch/transformers not installed")
class ModelLoading(unittest.TestCase):
    def test_load_failure_becomes_generator_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(g.GeneratorError) as ctx:
                g.make_vits_synth(str(Path(tmp) / "missing"))
        self.assertEqual(ctx.exception.code, g.EXIT_UNREACHABLE)
        self.assertIn("cannot load model", str(ctx.exception))


class StaleSafety(TempDirCase):
    def test_only_clip_named_files_are_deleted(self) -> None:
        plan = g.parse_plan(plan_json(str(self.out), []))
        stale = self.out / f"{'9' * 16}.ogg"
        for name in (stale.name, "notes.ogg", "keep.txt", f"{'A' * 16}.ogg", "manifest.json"):
            (self.out / name).write_bytes(b"x")
        self.assertEqual(g.stale_files(plan, {}), [stale])


class DryRun(TempDirCase):
    def test_keep_generate_delete(self) -> None:
        keep_hash, changed_hash, new_hash = "a" * 16, "b" * 16, "c" * 16
        (self.out / f"{keep_hash}.ogg").write_bytes(b"ogg")
        (self.out / f"{'d' * 16}.ogg").write_bytes(b"old")
        old = {
            "version": 1,
            "model": "m",
            "lang": "ckb",
            "clips": {
                "k.keep": {"v": {"file": f"{keep_hash}.ogg", "hash": keep_hash, "duration": 1.0}},
                "k.changed": {"v": {"file": f"{'d' * 16}.ogg", "hash": "d" * 16, "duration": 1.0}},
            },
        }
        (self.out / "manifest.json").write_text(json.dumps(old), encoding="utf-8")
        path = self.write_plan(
            plan_json(
                str(self.out),
                [entry("k.keep", "v", keep_hash), entry("k.changed", "v", changed_hash), entry("k.new", "v", new_hash)],
            )
        )
        code, out, _ = run_quiet(["--plan", str(path), "--dry-run"])
        self.assertEqual(code, 0)
        lines = {line.split()[0]: line for line in out.splitlines() if line.startswith("k.")}
        self.assertIn("keep", lines["k.keep"])
        self.assertIn("generate (changed)", lines["k.changed"])
        self.assertIn("generate (new)", lines["k.new"])
        self.assertIn(f"{'d' * 16}.ogg", out)
        self.assertIn("2 to generate, 1 kept, 1 to delete", out)
        self.assertTrue((self.out / f"{'d' * 16}.ogg").exists(), "dry run must not delete")

    def test_force_and_only(self) -> None:
        h1, h2 = "1" * 16, "2" * 16
        (self.out / f"{h1}.ogg").write_bytes(b"x")
        (self.out / f"{h2}.ogg").write_bytes(b"x")
        clips = {
            "a.x": {"v": {"file": f"{h1}.ogg", "hash": h1, "duration": 1}},
            "b.x": {"v": {"file": f"{h2}.ogg", "hash": h2, "duration": 1}},
        }
        (self.out / "manifest.json").write_text(json.dumps({"clips": clips}), encoding="utf-8")
        path = self.write_plan(plan_json(str(self.out), [entry("a.x", "v", h1), entry("b.x", "v", h2)]))
        _, out, _ = run_quiet(["--plan", str(path), "--dry-run", "--force", "--only", "a."])
        self.assertIn("1 entries, 1 to generate, 0 kept, 0 to delete", out)

    def test_estimate(self) -> None:
        self.assertEqual(g.estimated_bytes(100, 40000), int(100 * 0.075 * 5000))
        self.assertEqual(g.parse_bitrate("40k"), 40000)


class ManifestIO(TempDirCase):
    def test_round_trip_and_format(self) -> None:
        plan = g.parse_plan(plan_json(str(self.out), []))
        manifest = {"b": {"v": g.Clip("2.ogg", "2", 1.239)}, "a": {"v": g.Clip("1.ogg", "1", 3.0)}}
        g.write_manifest(plan, manifest)
        self.assertFalse((self.out / "manifest.json.tmp").exists())
        text = (self.out / "manifest.json").read_text(encoding="utf-8")
        self.assertLess(text.index('"a"'), text.index('"b"'))
        self.assertIn('\n "clips"', text)
        self.assertEqual(json.loads(text)["version"], plan.pipeline_version)
        back = g.read_manifest(self.out)
        self.assertEqual(back["b"]["v"].duration, 1.24)
        self.assertEqual(back["a"]["v"].file, "1.ogg")

    def test_unicode_not_escaped(self) -> None:
        plan = g.parse_plan(plan_json(str(self.out), []))
        g.write_manifest(plan, {"سلاو": {"v": g.Clip("1.ogg", "1", 1.0)}})
        self.assertIn("سلاو", (self.out / "manifest.json").read_text(encoding="utf-8"))


def tone_with_silence(seconds: float = 1.5, lead: float = 0.5, tail: float = 0.5, rate: int = RATE):
    import numpy as np

    t = np.arange(int(seconds * rate)) / rate
    voiced = sum(np.sin(2 * np.pi * F0 * k * t) / k for k in range(1, 12)) * 0.2
    voiced *= 0.5 + 0.5 * np.sin(2 * np.pi * 3 * t + 1.0) ** 2
    return np.concatenate((np.zeros(int(lead * rate)), voiced, np.zeros(int(tail * rate))))


def median_f0(audio, rate: int = RATE) -> float:
    import numpy as np
    import pyworld

    f0, _ = pyworld.harvest(np.ascontiguousarray(audio, dtype=np.float64), rate)
    voiced = f0[f0 > 0]
    return float(np.median(voiced))


@unittest.skipUnless(HAVE_CHAIN, "numpy/pyworld/pyloudnorm/soundfile not installed")
class ProcessingChain(unittest.TestCase):
    def test_trim_removes_silence(self) -> None:
        audio = tone_with_silence()
        trimmed = g.trim_silence(audio, RATE)
        self.assertLess(len(trimmed), len(audio) - int(0.6 * RATE))
        self.assertGreater(len(trimmed), int(1.5 * RATE))
        self.assertLess(len(trimmed), int(1.5 * RATE) + int(0.4 * RATE))

    def test_loudness_target(self) -> None:
        import pyloudnorm

        trimmed = g.trim_silence(tone_with_silence(), RATE)
        out = g.normalise_loudness(trimmed, RATE, 0.0)
        measured = pyloudnorm.Meter(RATE).integrated_loudness(out)
        self.assertAlmostEqual(measured, -16.0, delta=1.0)
        self.assertLessEqual(float(abs(out).max()), 10 ** (-1 / 20) + 1e-9)

    def test_gain_applied(self) -> None:
        import pyloudnorm

        trimmed = g.trim_silence(tone_with_silence(), RATE)
        out = g.normalise_loudness(trimmed, RATE, -6.0)
        self.assertAlmostEqual(pyloudnorm.Meter(RATE).integrated_loudness(out), -22.0, delta=1.0)

    def test_short_clip_loudness(self) -> None:
        import numpy as np

        short = tone_with_silence(0.25, 0.0, 0.0)
        out = g.normalise_loudness(short, RATE, 0.0)
        self.assertTrue(np.isfinite(out).all())
        self.assertGreater(float(abs(out).max()), 0.01)

    def test_peak_ceiling(self) -> None:
        trimmed = g.trim_silence(tone_with_silence(), RATE)
        out = g.normalise_loudness(trimmed, RATE, 20.0)
        self.assertLessEqual(float(abs(out).max()), 10 ** (-1 / 20) + 1e-9)

    def test_pitch_shift_octave(self) -> None:
        audio = g.trim_silence(tone_with_silence(), RATE)
        base = median_f0(audio)
        shifted = g.world_transform(audio, RATE, g.Settings(12, 1, 1, 0))
        self.assertAlmostEqual(median_f0(shifted) / base, 2.0, delta=0.1)

    def test_tempo_halves_speed(self) -> None:
        audio = g.trim_silence(tone_with_silence(), RATE)
        slowed = g.world_transform(audio, RATE, g.Settings(0, 0.5, 1, 0))
        self.assertAlmostEqual(len(slowed) / len(audio), 2.0, delta=0.1)

    def test_formant_warp_moves_envelope_only(self) -> None:
        audio = g.trim_silence(tone_with_silence(), RATE)
        warped = g.world_transform(audio, RATE, g.Settings(0, 1, 1.2, 0))
        self.assertAlmostEqual(median_f0(warped) / median_f0(audio), 1.0, delta=0.05)

    def test_neutral_settings_skip_world(self) -> None:
        audio = tone_with_silence()
        self.assertIs(g.world_transform(audio, RATE, g.Settings(0, 1, 1, 0)), audio)

    def test_quality_flags_long_silence(self) -> None:
        import numpy as np

        tone = tone_with_silence(0.5, 0, 0)
        gap = np.concatenate((tone, np.zeros(int(1.5 * RATE)), tone))
        issues = g.quality_issues(gap, gap, RATE, 60)
        self.assertTrue(any("internal silence" in i for i in issues))
        self.assertEqual(g.quality_issues(tone, tone, RATE, 15), [])

    def test_quality_flags_clipping_and_duration(self) -> None:
        import numpy as np

        clipped = np.ones(RATE)
        issues = g.quality_issues(clipped, clipped, RATE, 1)
        self.assertTrue(any("clipped" in i for i in issues))
        self.assertTrue(any("s/char" in i for i in issues))

    @unittest.skipUnless(HAVE_FFMPEG, "ffmpeg not installed")
    def test_ffmpeg_encode_valid_ogg(self) -> None:
        import soundfile

        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "clip.ogg"
            audio = g.trim_silence(tone_with_silence(), RATE)
            g.encode_opus(g.normalise_loudness(audio, RATE, 0.0), RATE, target, "40k")
            self.assertEqual(target.read_bytes()[:4], b"OggS")
            info = soundfile.info(str(target))
            self.assertEqual(info.channels, 1)
            self.assertEqual(info.samplerate, 48000)
            self.assertAlmostEqual(info.duration, len(audio) / RATE, delta=0.1)


@unittest.skipUnless(HAVE_CHAIN and HAVE_FFMPEG, "processing chain or ffmpeg unavailable")
class EndToEnd(TempDirCase):
    def test_full_generate_path_with_fake_synth(self) -> None:
        calls: list[str] = []

        def factory(_model: str):
            def synth(text: str):
                calls.append(text)
                return tone_with_silence(), RATE

            return synth

        h = ["1" * 16, "2" * 16, "3" * 16]
        entries = [
            entry("l.a", "m", h[0], settings={"semitones": -3, "tempo": 0.9, "formant": 0.95, "gainDb": 0}),
            entry("l.a", "f", h[1], settings={"semitones": 3, "tempo": 1.0, "formant": 1.1, "gainDb": -2}),
            entry("l.b", "m", h[2]),
        ]
        stale = self.out / f"{'9' * 16}.ogg"
        stale.write_bytes(b"old")
        path = self.write_plan(plan_json(str(self.out), entries))

        code, out, err = run_quiet(["--plan", str(path), "--strict"], synth_factory=factory)
        self.assertEqual(code, 0, err)
        self.assertEqual(len(calls), 1, "identical text is synthesised once per run")
        self.assertFalse(stale.exists())
        manifest = json.loads((self.out / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(set(manifest["clips"]), {"l.a", "l.b"})
        for key, voices in manifest["clips"].items():
            for clip in voices.values():
                self.assertEqual((self.out / clip["file"]).read_bytes()[:4], b"OggS")
                self.assertGreater(clip["duration"], 1.0)
        self.assertIn("total payload", out)

        mtime = (self.out / f"{h[2]}.ogg").stat().st_mtime_ns
        calls.clear()
        code, _, err = run_quiet(["--plan", str(path)], synth_factory=factory)
        self.assertEqual(code, 0, err)
        self.assertEqual(calls, [])
        self.assertEqual((self.out / f"{h[2]}.ogg").stat().st_mtime_ns, mtime)

        code, _, err = run_quiet(["--plan", str(path), "--force", "--only", "l.b"], synth_factory=factory)
        self.assertEqual(code, 0, err)
        self.assertEqual(len(calls), 1)
        self.assertTrue((self.out / f"{h[0]}.ogg").exists(), "--only leaves other clips alone")


if __name__ == "__main__":
    unittest.main()
