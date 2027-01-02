"""Reproduce the external-initializer index for PP-OCRv6 small recognition.

Modification by lakáspiac.com to the PaddlePaddle model (Apache-2.0):
load larger weights by byte range from the original ONNX file. The index
describes the original graph and avoids parsing the full model in WASM.

Offline rebuild from the repository root with Python 3.12:
  python -m pip install onnx==1.17.0 numpy==2.3.5 protobuf==5.29.3
  python scripts/prepare-photo-recognizer.py .local/recognizer-index.onnx
  cmp .local/recognizer-index.onnx dist/vendor/photo-scene-ocr/ppocrv6-small-rec-index.onnx

The original model is already vendored, pinned to:
https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx/resolve/b8f84f0b80c529de40b4fbb3544b84fa7233a513/inference.onnx
The site build uses both pinned files without running this script.
"""

import argparse
from hashlib import sha256
from pathlib import Path

import onnx
from onnx.external_data_helper import load_external_data_for_model, set_external_data

SOURCE = Path("dist/vendor/photo-scene-ocr/ppocrv6-small-rec.onnx")
UPSTREAM = "5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634"
INDEX = "f14e1f04073af0e61a48460e13f243f71a51da13900d5b5cd041dde4efa249d3"


def build_index():
    source = SOURCE.read_bytes()
    if sha256(source).hexdigest() != UPSTREAM:
        raise ValueError("Expected the pinned PaddlePaddle model")
    model = onnx.load_from_string(source)
    cursor = 0
    for tensor in model.graph.initializer:
        # Keep small constants inline. Locate each payload within its own
        # serialized tensor in the exact pinned file, in initializer order.
        if len(tensor.raw_data) < 1024:
            continue
        encoded = tensor.SerializeToString()
        start = source.index(encoded, cursor)
        cursor = start + len(encoded)
        offset = start + encoded.index(tensor.raw_data)
        set_external_data(tensor, SOURCE.name, offset=offset, length=len(tensor.raw_data))
        tensor.ClearField("raw_data")

    result = model.SerializeToString()
    if sha256(result).hexdigest() != INDEX:
        raise ValueError("Unexpected recognition index bytes")

    # Round-trip all external references through the ONNX loader. It explicitly
    # sets the DEFAULT location flag, absent in the original serialized file.
    restored = onnx.load_from_string(result)
    load_external_data_for_model(restored, str(SOURCE.parent))
    for tensor in restored.graph.initializer:
        tensor.ClearField("data_location")
    onnx.checker.check_model(restored)
    if restored != onnx.load_from_string(source):
        raise ValueError("The reconstructed recognition model differs from upstream")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    if args.destination.resolve() == SOURCE.resolve():
        parser.error("Use a separate output file")
    args.destination.write_bytes(build_index())
