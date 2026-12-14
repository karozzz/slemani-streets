# Voice clip generator

Offline pipeline that turns Sorani (`ckb`) mission dialogue into the OGG/Opus clips the game plays.
The browser never runs a model. Contract: `docs/sweep/voice.md`.

## Setup

```bash
python3 -m venv tools/voice/.venv
tools/voice/.venv/bin/pip install -r tools/voice/requirements.txt
```

PyPI's Linux `torch` wheel pulls large CUDA packages. Where `download.pytorch.org` is reachable, install the CPU
wheel first and the rest afterwards:

```bash
tools/voice/.venv/bin/pip install torch --index-url https://download.pytorch.org/whl/cpu
tools/voice/.venv/bin/pip install -r tools/voice/requirements.txt
```

`ffmpeg` with `libopus` must be on `PATH`.

## Usage

```bash
npm run voice:dry     # plan summary only: stdlib, no model, no network
npm run voice         # generate missing/changed clips and update the manifest
```

Both scripts build the plan first (`tools/voice/.plan.json`) and call `generate.py`. Direct use:

```bash
tools/voice/.venv/bin/python tools/voice/generate.py --plan tools/voice/.plan.json [flags]
```

| Flag                | Meaning                                                                                                                                             |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--plan PATH`       | Plan JSON (required).                                                                                                                               |
| `--dry-run`         | Print every entry (key, voice, hash, chars, generate/keep), files to delete, totals and an estimated payload size. Needs only the standard library. |
| `--force`           | Regenerate every clip even if its hash matches.                                                                                                     |
| `--only KEY_PREFIX` | Process only line keys that start with the prefix; other clips are left untouched.                                                                  |
| `--model-dir PATH`  | Load the model from a local checkpoint directory instead of the plan's model id.                                                                    |
| `--bitrate 40k`     | Opus bitrate (default 40k).                                                                                                                         |
| `--strict`          | Quality-check warnings (duration per character, clipping, long internal silence) become errors.                                                     |

Runs are incremental: an entry whose manifest hash matches and whose file exists is kept; clips no longer in the
plan are deleted; the manifest is rewritten atomically after each clip.

Exit codes: 0 ok, 1 failure, 2 invalid plan or non-Sorani model, 3 Meta MMS-TTS has no `ckb` model, 4 the official
language list is unreachable (host `dl.fbaipublicfiles.com` is needed), 5 missing dependency or ffmpeg.

## Model status

No official Meta MMS-TTS Sorani (`ckb`) model is confirmed; the official list lists Northern Kurdish (`kmr`) only.
The generator refuses any plan whose language is not `ckb` or whose model id's last path segment is not a Sorani
model (`ckb`, `mms-tts-ckb`, `mms-tts-ckb-script_arabic`; any other Kurdish code such as `kmr` in any segment is
refused), and for `facebook/mms-tts-*` ids it checks the official list for an exact `ckb` row before generating. It never substitutes another dialect. The model id is set
in `src/content/voices.ts`; a community checkpoint such as `razhan/mms-tts-ckb` needs its license confirmed first.

Hosts needed to generate: `huggingface.co`, `cdn-lfs.huggingface.co`, `*.hf.co`, `dl.fbaipublicfiles.com`, plus PyPI.

## License

MMS-TTS weights are CC-BY-NC 4.0 (non-commercial). Compatible with a game without monetization; commercial use would
require regenerating the clips with a differently licensed model.

## Tests

```bash
tools/voice/.venv/bin/python -m unittest tools/voice/test_generate.py
```

Processing-chain tests need numpy, pyworld, pyloudnorm and ffmpeg, and are skipped when unavailable.
