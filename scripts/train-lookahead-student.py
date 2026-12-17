"""Fit one action scorer using separate lookahead-generated game sets."""
import importlib.util
import json
import sys
from pathlib import Path

import numpy as np

spec = importlib.util.spec_from_file_location("capture_trainer", Path(__file__).with_name("train-capture-predictor.py"))
trainer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(trainer)

train, valid, output = map(Path, sys.argv[1:])
train_data, valid_data = json.loads(train.read_text()), json.loads(valid.read_text())
train_rows, valid_rows = train_data["decisions"], valid_data["decisions"]
if {r["seed"] for r in train_rows} & {r["seed"] for r in valid_rows}:
    raise ValueError("training and validation games overlap")
if not train_rows or not valid_rows:
    raise ValueError("no decisions collected")
def arrays(rows):
    return (np.asarray([r["spatial"] for r in rows], dtype=np.float64),
            np.asarray([r["captured"] for r in rows], dtype=np.float64))
x, y = arrays(train_rows)
xv, yv = arrays(valid_rows)
model = trainer.fit(x, y, xv, yv, 1)
model.update({"trainRows": len(y), "validationRows": len(yv),
              "trainSimulatorCalls": train_data["calls"], "validationSimulatorCalls": valid_data["calls"]})
output.write_text(json.dumps(model))
print(json.dumps({k: v for k, v in model.items() if k != "parameters"}))
