"""Reproduce the PP-OCRv6 small recognition layer tables (PaddlePaddle, Apache-2.0).

Modification by lakáspiac.com: extract weight locations and layer parameters
for the local WebAssembly kernels. Keep the original ONNX model unchanged.

Offline rebuild from the repository root with Python 3.12.14:
  python -m pip install onnx==1.17.0 numpy==2.3.5 protobuf==5.29.3
  python scripts/prepare-photo-recognizer.py .local/recognizer-layers.js
  cmp .local/recognizer-layers.js dist/property-photo-rec-layers.js

The original model is already vendored, pinned to:
https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx/resolve/b8f84f0b80c529de40b4fbb3544b84fa7233a513/inference.onnx
The site build uses both pinned files without running this script.
"""

import argparse
from hashlib import sha256
import json
from math import prod
from pathlib import Path

import onnx
from onnx import helper, numpy_helper

SOURCE = Path("dist/vendor/photo-scene-ocr/ppocrv6-small-rec.onnx")
UPSTREAM = "5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634"
LAYERS = "ad88c8a981099f4c06b4d3dadd697b40159dcaddbb08ad60d2575720814d4fd0"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def build_layers():
    source = SOURCE.read_bytes()
    require(sha256(source).hexdigest() == UPSTREAM, "Expected the pinned PaddlePaddle model")
    graph = onnx.load_from_string(source).graph
    nodes = graph.node
    tensors = {tensor.name: tensor for tensor in graph.initializer}
    offsets = {}
    cursor = 0
    for tensor in graph.initializer:
        # Locate whole serialized initializers in file order. Repeated raw
        # values alone are ambiguous. This model stores raw_data last.
        encoded = tensor.SerializeToString()
        cursor = source.index(encoded, cursor) + len(encoded)
        require(tensor.raw_data and encoded.endswith(tensor.raw_data), tensor.name)
        offsets[tensor.name] = cursor - len(tensor.raw_data)

    def weight(name, *shape):
        tensor = tensors[name]
        require(tensor.data_type == onnx.TensorProto.FLOAT and tuple(tensor.dims) == shape and
                len(tensor.raw_data) == 4 * prod(shape), name)
        return offsets[name]  # Byte offsets can be unaligned in the original file.

    conv, batch, dense, norm = [], [], [], []
    for i, node in enumerate(nodes):
        if node.op_type == "Conv":
            key = node.input[1]
            outputs, inputs, kh, kw = tensors[key].dims
            position = weight(key, outputs, inputs, kh, kw)
            attrs = {a.name: helper.get_attribute_value(a) for a in node.attribute}
            group = attrs["group"]
            require(attrs["dilations"] == [1, 1] and attrs["kernel_shape"] == [kh, kw] and
                    (attrs.get("pads") == [kh // 2, kw // 2] * 2 or
                     (attrs.get("auto_pad") == b"SAME_UPPER" and kh == kw == 2)), key)

            following = nodes[i + 1]
            require(following.input[0] == node.output[0], key)
            if following.op_type == "Add":
                bias = weight(following.input[1], 1, outputs, 1, 1)
            else:
                require(following.op_type == "BatchNormalization" and len(following.input) == 5, key)
                bias = 0  # No separate bias. Store scale, bias, mean and variance in order.
                batch.append([weight(name, outputs) for name in following.input[1:]])
            conv.append([position, bias, inputs * group, outputs, kh, kw, *attrs["strides"], group])

        elif node.op_type == "MatMul" and node.input[1] in tensors:
            # Attention products between activations have no learned weights.
            key = node.input[1]
            inputs, outputs = tensors[key].dims
            add = nodes[i + 1]
            require(add.op_type == "Add" and add.input[0] == node.output[0], key)
            dense.append([weight(key, inputs, outputs), weight(add.input[1], outputs), inputs, outputs])

        elif node.op_type == "Sub":
            # The export expresses layer normalization as primitive operations.
            block = nodes[i:i + 8]
            require([n.op_type for n in block] ==
                    ["Sub", "Pow", "ReduceMean", "Add", "Sqrt", "Div", "Mul", "Add"], node.name)
            epsilon = numpy_helper.to_array(tensors[block[3].input[1]]).item()
            norm.append([weight(block[6].input[1], 120), weight(block[7].input[1], 120), epsilon])

    require((len(conv), len(batch), len(dense), len(norm)) == (57, 3, 9, 5), "Unexpected layer counts")
    result = f"// Extracted from {SOURCE.name} (SHA-256 {UPSTREAM}).\n"
    for name, rows in (("convLayers", conv), ("batchLayers", batch),
                       ("denseLayers", dense), ("normLayers", norm)):
        lines = ["  " + json.dumps(row, separators=(",", ":"), allow_nan=False) for row in rows]
        result += f"export const {name}=[\n" + ",\n".join(lines) + "\n];\n"
    data = result.encode("ascii")
    require(sha256(data).hexdigest() == LAYERS, "Unexpected recognition layer bytes")
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    if args.destination.exists() and args.destination.samefile(SOURCE):
        parser.error("Use a separate output file")
    args.destination.write_bytes(build_layers())
