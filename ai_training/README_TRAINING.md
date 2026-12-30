# RahatRelay — AI Training Pipeline

This folder contains the supervised training data and local training script
for the RahatRelay **trilingual intent classifier** (English / Urdu script / Roman Urdu).

The trained model is **not required to run the app** — the backend uses a fully
deterministic offline NLP engine. The classifier is an optional enhancement that
can be loaded for faster batch triage or fine-tuned on a hosted LLM.

---

## 1. Files

| File | Purpose |
|---|---|
| `rahat_dataset.jsonl` | 47 labelled training examples across 9 intents (EN / اردو / Roman Urdu / mixed) |
| `train_intent_classifier.py` | Trains TF-IDF + Logistic Regression; saves `models/rahat_classifier.joblib` |
| `models/rahat_classifier.joblib` | Trained scikit-learn Pipeline (created by training script) |
| `models/label_map.json` | `{index: intent}` mapping |

---

## 2. Quick Start — Train Locally

```bash
# Install dependencies (once) — Python 3.10–3.13 recommended
pip install --upgrade scikit-learn joblib

# Run training (works from any directory; output goes to ai_training/models/)
python ai_training/train_intent_classifier.py
```

Expected output:
```
Loading dataset: rahat_dataset.jsonl
  47 examples  •  9 unique intents
...
Accuracy on held-out test set: 85.0%

✓ Model saved  : models/rahat_classifier.joblib
✓ Label map    : models/label_map.json
```

---

## 3. Dataset Format (`rahat_dataset.jsonl`)

Each line is a JSON object:

```jsonc
{
  "id":     "en_001",          // unique example ID
  "lang":   "en",              // "en" | "ur" | "roman_urdu" | "mixed"
  "text":   "7 people trapped on roof in Sector A, need rescue",
  "intent": "flood_rescue",    // see Intent Labels below
  "slots": {
    "sector":        "Sector A",
    "landmark":      "near the canal",
    "householdSize": 7,
    "needType":      "RESCUE",
    "flags":         ["children", "medical"]
    // home-help examples also include:
    // "category": "ELECTRICAL",
    // "topic":    "sparking_panel",
    // "diy":      "call_professional",
    // "safety":   "danger"
  }
}
```

### Intent Labels

| Intent | Description |
|---|---|
| `flood_rescue` | Trapped, water rising, evacuation needed |
| `flood_medical` | Medical emergency in flood context |
| `flood_food` | Food / water / ration need |
| `flood_shelter` | Shelter / blankets needed |
| `home_electrical` | Electrical issue (socket, fan, wiring, sparks) |
| `home_plumbing` | Plumbing issue (tap, pipe, drain, motor) |
| `home_sanitary` | Sanitary issue (toilet, sewer, smell) |
| `home_appliance` | Appliance issue (geyser, fridge, AC, washing machine) |
| `home_civil` | Civil / structural (wall crack, roof, plaster) |

---

## 4. Expanding the Dataset

1. Open `rahat_dataset.jsonl` in any text editor.
2. Add one JSON object per line following the format above.
3. Use balanced coverage:
   - Aim for **at least 5 examples per intent per language**.
   - Include natural mixed-language sentences (code-switching is common in Pakistan).
   - Add edge cases: short replies ("6 log hain"), numbered sectors ("Sector 2"), misspellings.
4. Rerun `python train_intent_classifier.py` — it will retrain from scratch.

---

## 5. Using the Trained Model in Python

```python
import joblib
pipeline = joblib.load("ai_training/models/rahat_classifier.joblib")

texts = [
    "paani ghar mein aa gaya, 5 log hain Sector B mein",   # Roman Urdu
    "بجلی کے بورڈ سے چنگاریاں نکل رہی ہیں",               # Urdu script
    "The tap keeps dripping even when fully closed",        # English
]
preds = pipeline.predict(texts)
probs = pipeline.predict_proba(texts).max(axis=1)
for text, pred, conf in zip(texts, preds, probs):
    print(f"{pred:<30} ({conf:.2f})  ←  {text[:60]}")
```

---

## 6. Exporting for LLM Fine-Tuning

### OpenAI Supervised Fine-Tuning Format

Each example becomes a `{"messages": [...]}` chat record:

```python
import json, pathlib

dataset = [json.loads(l) for l in
           pathlib.Path("ai_training/rahat_dataset.jsonl").read_text("utf-8").splitlines() if l.strip()]

with open("ai_training/openai_finetune.jsonl", "w", encoding="utf-8") as fh:
    for ex in dataset:
        fh.write(json.dumps({
            "messages": [
                {"role": "system", "content":
                 "You are RahatRelay AI. Classify the user's message intent and extract slots."},
                {"role": "user",   "content": ex["text"]},
                {"role": "assistant", "content": json.dumps({
                    "intent": ex["intent"],
                    "slots":  ex.get("slots", {})
                }, ensure_ascii=False)}
            ]
        }, ensure_ascii=False) + "\n")

print("Written openai_finetune.jsonl — upload to https://platform.openai.com/finetune")
```

### Google Gemini Supervised Fine-Tuning Format

Gemini uses `input_text` / `output_text` pairs:

```python
import json, pathlib, csv

dataset = [json.loads(l) for l in
           pathlib.Path("ai_training/rahat_dataset.jsonl").read_text("utf-8").splitlines() if l.strip()]

with open("ai_training/gemini_finetune.jsonl", "w", encoding="utf-8") as fh:
    for ex in dataset:
        fh.write(json.dumps({
            "input_text":  ex["text"],
            "output_text": json.dumps({"intent": ex["intent"], "slots": ex.get("slots", {})},
                                      ensure_ascii=False)
        }, ensure_ascii=False) + "\n")

print("Written gemini_finetune.jsonl — upload via Google AI Studio > Create tuned model")
```

---

## 7. Notes

- The TF-IDF character n-gram vectoriser (`char_wb`, `ngram_range=(2,5)`) handles all three scripts
  without any language-specific tokeniser.
- For best results with Urdu script, ensure the training machine uses UTF-8 as the default encoding.
- The model is intentionally small (~2 MB) to run on the exhibition laptop without a GPU.
- The backend offline fallback engine (`RahatAiService.extractIntakeSlots`) remains the
  primary slot extractor; this classifier supplements it for intent routing.
