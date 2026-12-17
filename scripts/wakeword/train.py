#!/usr/bin/env python3
import argparse
import hashlib
import json
import math
import wave
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper
from scipy.signal import resample_poly
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import confusion_matrix, roc_auc_score

SR = 16000
CHUNK = 1280
FRAMES = 16
WIDTH = CHUNK * FRAMES


def read_wav(path):
    with wave.open(str(path), "rb") as stream:
        if stream.getcomptype() != "NONE":
            raise ValueError(f"{path}: WAV must be PCM")
        channels = stream.getnchannels()
        width = stream.getsampwidth()
        rate = stream.getframerate()
        frames = stream.readframes(stream.getnframes())
    if channels != 1 or width != 2:
        raise ValueError(f"{path}: expected mono PCM16")
    audio = np.frombuffer(frames, dtype="<i2").astype(np.float32)
    if rate != SR:
        divisor = math.gcd(rate, SR)
        audio = resample_poly(audio, SR // divisor, rate // divisor).astype(np.float32)
    return audio / 32768.0


def fixed_feature(audio):
    audio = np.asarray(audio, dtype=np.float32)
    if len(audio) < WIDTH:
        audio = np.pad(audio, (0, WIDTH - len(audio)))
    if len(audio) > WIDTH:
        start = (len(audio) - WIDTH) // 2
        audio = audio[start:start + WIDTH]
    peak = float(np.max(np.abs(audio)))
    if peak > 0:
        audio = audio / peak
    return audio.astype(np.float32)


def wav_files(root):
    return sorted(path for path in root.rglob("*") if path.suffix.lower() == ".wav")


def speaker(path, root):
    relative = path.relative_to(root)
    parts = relative.parts
    return parts[1] if len(parts) > 2 else parts[0]


def validate(dataset):
    dataset = dataset.resolve()
    categories = ("positive", "negative", "noise")
    report = {"root": str(dataset), "categories": {}, "ok": True}
    for category in categories:
        root = dataset / category
        files = wav_files(root) if root.exists() else []
        speakers = sorted({speaker(path, root) for path in files})
        category_report = {"count": len(files), "speakers": speakers}
        category_report["duration_seconds"] = sum(len(read_wav(path)) / SR for path in files)
        report["categories"][category] = category_report
        if category in ("positive", "negative") and not speakers:
            report["ok"] = False
    if sum(report["categories"][name]["count"] for name in categories) == 0:
        report["ok"] = False
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return report


def split(files, speakers, seed=31):
    unique = sorted(set(speakers))
    rng = np.random.default_rng(seed)
    rng.shuffle(unique)
    positive_speakers = sorted({item[1] for item in files if item[2] == 1})
    negative_speakers = sorted({item[1] for item in files if item[2] == 0})
    rng.shuffle(positive_speakers)
    rng.shuffle(negative_speakers)
    train_speakers = set()
    val_speakers = set()
    test_speakers = set()
    for groups in (positive_speakers, negative_speakers):
        if len(groups) == 1:
            train_speakers.add(groups[0])
            continue
        train_end = max(1, int(len(groups) * 0.7))
        val_end = max(train_end, int(len(groups) * 0.85))
        train_speakers.update(groups[:train_end])
        val_speakers.update(groups[train_end:val_end])
        test_speakers.update(groups[val_end:])
    train_speakers.update(
        speaker for speaker in unique if speaker not in train_speakers and speaker not in val_speakers
        and speaker not in test_speakers and len(train_speakers) == 0
    )
    return (
        [item for item in files if item[1] in train_speakers],
        [item for item in files if item[1] in val_speakers],
        [item for item in files if item[1] in test_speakers],
    )


def collect(dataset):
    items = []
    for category, label in (("positive", 1), ("negative", 0), ("noise", 0)):
        root = dataset / category
        if not root.exists():
            continue
        for path in wav_files(root):
            items.append((path, speaker(path, root), label))
    return items


def train(dataset, output):
    report = validate(dataset)
    if not report["ok"]:
        raise SystemExit("Dataset validation failed")
    items = collect(dataset)
    speakers = [person for _, person, _ in items]
    partitions = split(items, speakers)
    names = ("train", "validation", "test")
    sets = {}
    for name, selected in zip(names, partitions):
        X = (
            np.stack([fixed_feature(read_wav(path)) for path, _, _ in selected])
            if selected
            else np.empty((0, WIDTH), dtype=np.float32)
        )
        y = np.asarray([label for _, _, label in selected], dtype=np.int64)
        sets[name] = (X, y)
    X, y = sets["train"]
    if len(np.unique(y)) != 2:
        raise SystemExit("Training requires positive and negative samples")
    classifier = LogisticRegression(max_iter=300, class_weight="balanced", random_state=31)
    classifier.fit(X, y)
    threshold = calibrate(classifier, *sets["validation"])

    export_path = output.resolve()
    export_path.parent.mkdir(parents=True, exist_ok=True)
    export_model(classifier, export_path)
    metrics = evaluate(classifier, threshold, sets)
    metrics["threshold"] = threshold
    metrics["model_size_bytes"] = export_path.stat().st_size
    metrics["dataset_sha256"] = dataset_digest(dataset)
    (export_path.with_suffix(".json")).write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    print(json.dumps(metrics, indent=2))
    print(f"ONNX model: {export_path}")


def calibrate(classifier, X, y):
    if len(X) == 0:
        return 0.5
    scores = classifier.predict_proba(X)[:, 1]
    best = (0.5, -1.0)
    for threshold in np.linspace(0.05, 0.95, 181):
        prediction = scores >= threshold
        positive = y == 1
        negative = y == 0
        recall = float(np.mean(prediction[positive])) if np.any(positive) else 0.0
        false_alarm = float(np.mean(prediction[negative])) if np.any(negative) else 0.0
        score = recall - false_alarm
        if score > best[1]:
            best = (float(threshold), score)
    return best[0]


def evaluate(classifier, threshold, sets):
    result = {}
    for name, (X, y) in sets.items():
        if len(X) == 0:
            result[name] = {"count": 0}
            continue
        scores = classifier.predict_proba(X)[:, 1]
        prediction = scores >= threshold
        matrix = confusion_matrix(y, prediction, labels=[0, 1])
        tn, fp, fn, tp = matrix.ravel()
        metrics = {
            "count": len(y),
            "true_positives": int(tp),
            "false_positives": int(fp),
            "true_negatives": int(tn),
            "false_negatives": int(fn),
            "recall": float(tp / (tp + fn)) if tp + fn else 0.0,
            "false_positive_rate": float(fp / (fp + tn)) if fp + tn else 0.0,
        }
        if len(np.unique(y)) == 2:
            metrics["roc_auc"] = float(roc_auc_score(y, scores))
        result[name] = metrics
    return result


def export_model(classifier, path):
    coef = classifier.coef_[0].astype(np.float32)
    intercept = np.asarray([classifier.intercept_[0]], dtype=np.float32)

    chunk = helper.make_tensor_value_info("chunk", TensorProto.FLOAT, [1, CHUNK])
    state = helper.make_tensor_value_info("state", TensorProto.FLOAT, [1, WIDTH])
    score = helper.make_tensor_value_info("score", TensorProto.FLOAT, [1, 1])
    state_out = helper.make_tensor_value_info("state_out", TensorProto.FLOAT, [1, WIDTH])

    weights = helper.make_tensor("weights", TensorProto.FLOAT, [WIDTH, 1], vals=coef.tolist())
    bias = helper.make_tensor("bias", TensorProto.FLOAT, [1], vals=intercept.tolist())
    nodes = [
        helper.make_node("Slice", ["state", "starts", "ends", "axes"], ["old_tail"]),
        helper.make_node("Concat", ["old_tail", "chunk"], ["rolling"], axis=1),
        helper.make_node("MatMul", ["rolling", "weights"], ["logit"]),
        helper.make_node("Add", ["logit", "bias"], ["logit_bias"]),
        helper.make_node("Sigmoid", ["logit_bias"], ["score"]),
        helper.make_node("Identity", ["rolling"], ["state_out"]),
    ]
    initializers = [
        weights,
        bias,
        helper.make_tensor("starts", TensorProto.INT64, [1], vals=[CHUNK]),
        helper.make_tensor("ends", TensorProto.INT64, [1], vals=[WIDTH]),
        helper.make_tensor("axes", TensorProto.INT64, [1], vals=[1]),
    ]
    graph = helper.make_graph(nodes, "obarito_wakeword", [chunk, state], [score, state_out], initializers)
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)])
    model.ir_version = 10
    onnx.checker.check_model(model)
    onnx.save_model(model, path)


def dataset_digest(dataset):
    digest = hashlib.sha256()
    for path in wav_files(dataset):
        digest.update(path.relative_to(dataset).as_posix().encode("utf-8"))
        digest.update(path.read_bytes())
    return digest.hexdigest()


def record(output, category, speaker_name, duration, device):
    try:
        import sounddevice as sd
    except ImportError as error:
        raise SystemExit("Install sounddevice or use the requirements file") from error
    output = output / category / speaker_name
    output.mkdir(parents=True, exist_ok=True)
    existing = len(wav_files(output))
    path = output / f"{speaker_name}-{existing + 1:04d}.wav"
    print(f"Recording {duration:.1f}s to {path}")
    audio = sd.rec(int(duration * SR), samplerate=SR, channels=1, dtype="int16", device=device)
    sd.wait()
    import scipy.io.wavfile
    scipy.io.wavfile.write(path, SR, audio)
    print(path)


def synth(output, count=8):
    rng = np.random.default_rng(31)
    output = output.resolve()
    for category, speaker in (
        ("positive", "synthetic-positive"),
        ("negative", "synthetic-negative"),
        ("noise", "synthetic-noise"),
    ):
        (output / category / speaker).mkdir(parents=True, exist_ok=True)
    for index in range(count):
        t = np.arange(SR, dtype=np.float32) / SR
        positive = 0.35 * np.sin(2 * np.pi * (520 + index * 7) * t)
        positive += 0.15 * np.sin(2 * np.pi * (1040 + index * 3) * t)
        negative = rng.normal(0, 0.08, SR).astype(np.float32)
        noise = rng.normal(0, 0.03, SR).astype(np.float32)
        import scipy.io.wavfile
        scipy.io.wavfile.write(output / "positive" / "synthetic-positive" / f"p{index}.wav", SR, (positive * 32767).astype("<i2"))
        scipy.io.wavfile.write(output / "negative" / "synthetic-negative" / f"n{index}.wav", SR, (negative * 32767).astype("<i2"))
        scipy.io.wavfile.write(output / "noise" / "synthetic-noise" / f"z{index}.wav", SR, (noise * 32767).astype("<i2"))
    print(output)


def main():
    parser = argparse.ArgumentParser(description="CPU OBARITO wake-word pipeline")
    subcommands = parser.add_subparsers(dest="command", required=True)

    validate_parser = subcommands.add_parser("validate")
    validate_parser.add_argument("dataset", type=Path)

    train_parser = subcommands.add_parser("train")
    train_parser.add_argument("dataset", type=Path)
    train_parser.add_argument("--output", type=Path, default=Path("models/obarito.onnx"))

    eval_parser = subcommands.add_parser("eval")
    eval_parser.add_argument("dataset", type=Path)
    eval_parser.add_argument("model", type=Path)
    eval_parser.add_argument("--threshold", type=float, default=0.5)

    record_parser = subcommands.add_parser("record")
    record_parser.add_argument("output", type=Path)
    record_parser.add_argument("--category", choices=("positive", "negative", "noise"), required=True)
    record_parser.add_argument("--speaker", required=True)
    record_parser.add_argument("--duration", type=float, default=2.0)
    record_parser.add_argument("--device")

    synth_parser = subcommands.add_parser("synth-fixtures")
    synth_parser.add_argument("output", type=Path)
    synth_parser.add_argument("--count", type=int, default=8)

    args = parser.parse_args()
    if args.command == "validate":
        validate(args.dataset)
    elif args.command == "train":
        train(args.dataset, args.output)
    elif args.command == "eval":
        eval_onnx(args.dataset, args.model, args.threshold)
    elif args.command == "record":
        record(args.output, args.category, args.speaker, args.duration, args.device)
    elif args.command == "synth-fixtures":
        synth(args.output, args.count)


def eval_onnx(dataset, model_path, threshold):
    import onnxruntime as ort
    session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
    correct = {1: 0, 0: 0}
    total = {1: 0, 0: 0}
    for category, label in (("positive", 1), ("negative", 0), ("noise", 0)):
        root = dataset / category
        for path in wav_files(root):
            state = np.zeros([1, WIDTH], dtype=np.float32)
            audio = fixed_feature(read_wav(path))
            positive = False
            for offset in range(0, WIDTH, CHUNK):
                chunk = audio[offset:offset + CHUNK].reshape(1, CHUNK)
                score, state = session.run(["score", "state_out"], {"chunk": chunk, "state": state})
                positive = positive or float(np.asarray(score).reshape(-1)[0]) >= threshold
            total[label] += 1
            correct[label] += int(positive == bool(label))
    result = {
        "positive_recall": correct[1] / total[1] if total[1] else 0.0,
        "negative_rejection": correct[0] / total[0] if total[0] else 0.0,
        "threshold": threshold,
    }
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
