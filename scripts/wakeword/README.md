# OBARITO wake-word training

This pipeline trains a small CPU classifier from local WAV recordings. It does not download datasets,
use LiveKit or other paid services, or alter the voice conversation architecture.

Synthetic fixtures verify the pipeline only. They must not be reported as real wake-word accuracy.

## Setup

Use Python 3.12:

```powershell
py -3.12 -m venv .venv-wakeword
.venv-wakeword\Scripts\python -m pip install -r scripts/wakeword/requirements.txt
```

## Dataset layout

```text
data/wakeword/
  positive/<speaker-id>/<sample>.wav
  negative/<speaker-id>/<sample>.wav
  noise/<sample>.wav
```

All clips should be PCM16 WAV. The utility resamples to 16 kHz and validates mono audio.
Use 120–300 positive clips across at least 40 distinct speakers, and 300+ unrelated/noise clips
for a useful real model.

Record a positive sample for each natural pronunciation:

- Bengali: `অবারিত`
- International: `Obarito`, `Oborit`, `Obarit`, `Aborito`

## Commands

```powershell
.venv-wakeword\Scripts\python scripts/wakeword/train.py validate data/wakeword
.venv-wakeword\Scripts\python scripts/wakeword/train.py record data/wakeword --category positive --speaker speaker-01
.venv-wakeword\Scripts\python scripts/wakeword/train.py train data/wakeword --output models/obarito.onnx
.venv-wakeword\Scripts\python scripts/wakeword/train.py eval data/wakeword models/obarito.onnx --threshold 0.5
```

For a fast synthetic pipeline check:

```powershell
.venv-wakeword\Scripts\python scripts/wakeword/train.py synth-fixtures .\tmp\obarito-fixtures
.venv-wakeword\Scripts\python scripts/wakeword/train.py train .\tmp\obarito-fixtures --output .\tmp\obarito.onnx
.venv-wakeword\Scripts\python scripts/wakeword/train.py eval .\tmp\obarito-fixtures .\tmp\obarito.onnx --threshold 0.5
```

The output ONNX has:

- `chunk`: `[1,1280]` mono float audio at 16 kHz
- `state`: `[1,20480]` rolling 1.28-second raw audio state
- `score`: sigmoid wake score
- `state_out`: next rolling state

This matches the existing `@livekit/wakeword` streaming contract. This is a starting point and
requires real speaker-disjoint data before deployment.
