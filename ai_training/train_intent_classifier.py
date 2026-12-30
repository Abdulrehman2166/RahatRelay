#!/usr/bin/env python3
"""
RahatRelay — Offline Trilingual Intent Classifier
==================================================
Trains a lightweight TF-IDF + Logistic Regression intent classifier
on `rahat_dataset.jsonl` (English / Urdu script / Roman Urdu).

Output:
  models/rahat_classifier.joblib   — scikit-learn Pipeline (vectoriser + classifier)
  models/label_map.json            — {index: intent_label} mapping

Usage:
  pip install scikit-learn joblib
  python train_intent_classifier.py

For LLM fine-tuning export see README_TRAINING.md.
"""

from __future__ import annotations

import json
import os
import pathlib
import sys

# ---------------------------------------------------------------------------
# 1. Load dataset
# ---------------------------------------------------------------------------
SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
DATASET_PATH = SCRIPT_DIR / "rahat_dataset.jsonl"
MODELS_DIR = SCRIPT_DIR / "models"


def load_dataset(path: pathlib.Path) -> tuple[list[str], list[str]]:
    """Return (texts, labels) from a JSONL file, skipping malformed lines."""
    texts: list[str] = []
    labels: list[str] = []
    skipped = 0
    with path.open(encoding="utf-8") as fh:
        for lineno, raw in enumerate(fh, start=1):
            raw = raw.strip()
            if not raw:
                continue
            try:
                record = json.loads(raw)
            except json.JSONDecodeError as exc:
                print(f"  [WARN] line {lineno}: malformed JSON — {exc}", file=sys.stderr)
                skipped += 1
                continue
            text = str(record.get("text", "")).strip()
            intent = str(record.get("intent", "")).strip()
            if not text or not intent:
                skipped += 1
                continue
            texts.append(text)
            labels.append(intent)
    if skipped:
        print(f"  [WARN] Skipped {skipped} malformed or incomplete records.")
    return texts, labels


# ---------------------------------------------------------------------------
# 2. Main training function
# ---------------------------------------------------------------------------
def train(dataset_path: pathlib.Path = DATASET_PATH,
          models_dir: pathlib.Path = MODELS_DIR) -> None:
    # --- Import after argparse so --help is fast with no sklearn installed ---
    try:
        from sklearn.feature_extraction.text import TfidfVectorizer
        from sklearn.linear_model import LogisticRegression
        from sklearn.metrics import classification_report, accuracy_score
        from sklearn.model_selection import train_test_split
        from sklearn.pipeline import Pipeline
        import joblib
    except (ImportError, AttributeError) as exc:
        sys.exit(
            f"[ERROR] scikit-learn / joblib unavailable or incompatible with this Python: {exc}\n"
            "Install with:  pip install --upgrade scikit-learn joblib\n"
            "(Use Python 3.10–3.13 for the most stable scikit-learn + scipy wheels.)"
        )

    if not dataset_path.exists():
        sys.exit(f"[ERROR] Dataset not found: {dataset_path}")

    print(f"Loading dataset: {dataset_path}")
    texts, labels = load_dataset(dataset_path)
    print(f"  {len(texts)} examples  •  {len(set(labels))} unique intents")
    if len(texts) < 10:
        sys.exit("[ERROR] Dataset too small to train (need at least 10 examples).")

    # Print label distribution
    from collections import Counter
    dist = Counter(labels)
    for intent, count in sorted(dist.items()):
        print(f"  {intent:<35} {count:>3} examples")
    print()

    # --- 80 / 20 stratified split (fall back to non-stratified for tiny datasets) ---
    try:
        X_train, X_test, y_train, y_test = train_test_split(
            texts, labels, test_size=0.20, random_state=42, stratify=labels
        )
    except ValueError:
        # Some classes have only one sample; can't stratify
        X_train, X_test, y_train, y_test = train_test_split(
            texts, labels, test_size=0.20, random_state=42
        )

    print(f"Train: {len(X_train)}  |  Test: {len(X_test)}\n")

    # --- Pipeline: character-level TF-IDF works across all three languages ---
    pipeline = Pipeline([
        ("tfidf", TfidfVectorizer(
            analyzer="char_wb",   # character n-grams: handles Urdu script + Roman Urdu
            ngram_range=(2, 5),   # bi- to 5-grams
            max_features=12_000,
            sublinear_tf=True,
            strip_accents=None,   # keep diacritics for Urdu
        )),
        ("clf", LogisticRegression(
            max_iter=1000,
            C=5.0,
            class_weight="balanced",
            random_state=42,
            solver="lbfgs",
            multi_class="auto",
        )),
    ])

    print("Training TF-IDF + Logistic Regression …")
    pipeline.fit(X_train, y_train)

    # --- Evaluation ---
    y_pred = pipeline.predict(X_test)
    acc = accuracy_score(y_test, y_pred)
    print(f"\nAccuracy on held-out test set: {acc * 100:.1f}%\n")
    print("Classification report:")
    print(classification_report(y_test, y_pred, zero_division=0))

    # --- Save model ---
    models_dir.mkdir(parents=True, exist_ok=True)
    model_path = models_dir / "rahat_classifier.joblib"
    label_map_path = models_dir / "label_map.json"

    joblib.dump(pipeline, model_path)
    all_labels = sorted(set(labels))
    label_map = {str(i): lbl for i, lbl in enumerate(all_labels)}
    label_map_path.write_text(json.dumps(label_map, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"\n✓ Model saved  : {model_path}")
    print(f"✓ Label map    : {label_map_path}")

    # --- Quick sanity inference ---
    samples = [
        ("en",        "7 people trapped on roof Sector A, children, need rescue"),
        ("ur",        "سیکٹر بی میں ۴ افراد ہیں، پانی بڑھ رہا ہے"),
        ("roman_ur",  "pani ghar mein ghus gaya, ammi bimar, bachao"),
        ("en_home",   "tap is dripping, washer needs replacement"),
        ("ur_elec",   "بجلی کے بورڈ سے چنگاریاں نکل رہی ہیں"),
    ]
    print("\nSanity predictions:")
    for tag, text in samples:
        pred = pipeline.predict([text])[0]
        proba = pipeline.predict_proba([text]).max()
        print(f"  [{tag:12}] → {pred:<35} (conf {proba:.2f})")

    print("\nDone.")


# ---------------------------------------------------------------------------
# 3. Entry point
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(
        description="Train the RahatRelay trilingual intent classifier."
    )
    parser.add_argument(
        "--dataset", default=str(DATASET_PATH),
        help="Path to rahat_dataset.jsonl (default: %(default)s)"
    )
    parser.add_argument(
        "--models-dir", default=str(MODELS_DIR),
        help="Directory to save model files (default: %(default)s)"
    )
    args = parser.parse_args()

    train(
        dataset_path=pathlib.Path(args.dataset),
        models_dir=pathlib.Path(args.models_dir),
    )
