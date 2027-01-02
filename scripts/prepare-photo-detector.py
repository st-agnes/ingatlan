"""Reproduce the PP-OCRv5 mobile detector assets (PaddlePaddle, Apache-2.0).

Modification by lakáspiac.com: apply ONNX Runtime's CPU graph fusions,
then export the resulting FP32 tensors and instructions for the local
WebAssembly kernels. No training or quantization is performed.

Offline build from the repository root, tested on Linux x86-64, Python 3.12.14:
  python -m pip install onnx==1.17.0 onnxruntime==1.23.2 numpy==2.3.5 protobuf==5.29.3
  python scripts/prepare-photo-detector.py inference.onnx .local/detector
  cmp .local/detector/detector-graph.json dist/vendor/photo-scene-ocr/detector-graph.json
  cmp .local/detector/detector-weights.bin dist/vendor/photo-scene-ocr/detector-weights.bin

Use inference.onnx from the pinned upstream revision:
https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d/inference.onnx
The build is not needed at runtime or during site deployment.
"""

import argparse
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import onnx
from onnx import helper, numpy_helper
import onnxruntime as ort

SOURCE = "a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d"
GRAPH = "a36dfb6a623eaf1da29651a567e58e4582ee6552eedcc45f78813af21adf3591"
WEIGHTS = "b396be7f226166d4638e8d2f4d761e8f4e4d393e9f1690db25593ec0006078e2"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def optimize(source):
    require(ort.__version__ == "1.23.2", "Use the pinned ONNX Runtime version")
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    # Extended fuses bias, activation and normalization without introducing
    # the machine-specific NCHWc layout enabled by ORT_ENABLE_ALL.
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_EXTENDED
    with TemporaryDirectory() as folder:
        path = Path(folder) / "optimized.onnx"
        options.optimized_model_filepath = str(path)
        ort.InferenceSession(source, sess_options=options, providers=["CPUExecutionProvider"])
        return onnx.load(path).graph


def export(graph):
    require(len(graph.input) == len(graph.output) == 1, "Expected one input and output")
    constants = {item.name: numpy_helper.to_array(item) for item in graph.initializer}
    require(all(t.dtype == np.float32 for t in constants.values()), "Expected FP32 tensors")
    # Use offsets in first-use order so protobuf map/initializer ordering and
    # internal tensor names cannot affect the exported bytes.
    weights = bytearray()
    offsets = {}
    resize_constants = set()

    def weight(name):
        if name not in offsets:
            offsets[name] = len(weights)
            weights.extend(constants[name].astype("<f4", copy=False).tobytes())
        return offsets[name]

    # Instructions are [operation, input instruction IDs, parameters].
    # -1 identifies the input image. FP32 weights use little-endian byte offsets.
    steps = []
    ids = {graph.input[0].name: -1}
    for node in graph.node:
        op = node.op_type
        attrs = {a.name: helper.get_attribute_value(a) for a in node.attribute}
        args = [ids[key] for key in node.input if key in ids]
        init = [key for key in node.input if key in constants]
        require(len(args) + len(init) == len(node.input) and len(node.output) == 1,
                f"Unexpected inputs or outputs for {node.name}")
        require(node.domain == ("com.microsoft" if op == "FusedConv" else ""), node.name)

        params = []
        if op in ("Conv", "FusedConv", "ConvTranspose"):
            kernel = constants[init[0]]
            pads = attrs["pads"]
            strides = attrs["strides"]
            groups = attrs.get("group", 1)
            activation = attrs.get("activation", b"").decode("ascii")
            require(attrs["auto_pad"] == b"NOTSET" and pads == pads[:2] * 2 and
                    attrs["dilations"] == [1, 1] and list(kernel.shape[2:]) == attrs["kernel_shape"] and
                    activation in ("", "Relu", "HardSigmoid"), node.name)
            if op == "ConvTranspose":
                require(kernel.shape[2:] == (2, 2) and strides == [2, 2] and
                        not any(pads) and groups == 1 and len(init) == 1, node.name)
            channels = kernel.shape[1 if op == "ConvTranspose" else 0]
            params = [weight(init[0]), weight(init[1]) if len(init) > 1 else -1,
                      channels, *kernel.shape[2:], *strides, *pads[:2], groups,
                      activation, *attrs.get("activation_params", [])]
        elif op in ("Mul", "Add"):
            if init:
                params = [weight(init[0]), int(constants[init[0]].size)]
        elif op == "HardSigmoid":
            params = [attrs["alpha"], attrs["beta"]]
        elif op == "BatchNormalization":
            params = [*(weight(key) for key in init), attrs["epsilon"]]
        elif op == "Resize":
            # The empty ROI and [1, 1, s, s] scales reduce to a single integer.
            roi, scales = (constants[key] for key in init)
            scale = int(scales[-1])
            require(attrs["mode"] == b"nearest" and attrs["nearest_mode"] == b"floor" and
                    attrs["coordinate_transformation_mode"] == b"asymmetric" and roi.size == 0 and
                    np.array_equal(scales, [1, 1, scale, scale]) and scale in (2, 4, 8), node.name)
            params = [scale]
            resize_constants.update(init)
        elif op == "Concat":
            require(attrs["axis"] == 1, node.name)
        else:
            require(op in ("Relu", "Sigmoid", "GlobalAveragePool"), f"Unsupported operator {op}")

        ids[node.output[0]] = len(steps)
        steps.append([op, args, params])

    require(ids[graph.output[0].name] == len(steps) - 1, "Expected final detector map")
    require(offsets.keys() | resize_constants == constants.keys(), "Unaccounted tensor")
    encoded = json.dumps(steps, separators=(",", ":"), allow_nan=False).encode("ascii")
    return encoded, weights


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path, help="directory for both generated assets")
    args = parser.parse_args()
    source = args.source.read_bytes()
    require(sha256(source).hexdigest() == SOURCE, "Expected pinned PaddlePaddle source")
    graph, weights = export(optimize(source))
    require(sha256(graph).hexdigest() == GRAPH, "Unexpected detector graph bytes")
    require(sha256(weights).hexdigest() == WEIGHTS, "Unexpected detector weight bytes")
    graph_file = args.destination / "detector-graph.json"
    weights_file = args.destination / "detector-weights.bin"
    require(all(not file.exists() or not file.samefile(args.source)
                for file in (graph_file, weights_file)), "Use separate output files")
    args.destination.mkdir(parents=True, exist_ok=True)
    graph_file.write_bytes(graph)
    weights_file.write_bytes(weights)


if __name__ == "__main__":
    main()
