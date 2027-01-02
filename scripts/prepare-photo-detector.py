"""Reproduce the channel-tiled PP-OCRv5 mobile detector (PaddlePaddle, Apache-2.0).

Modification by lakáspiac.com: evaluate two channel-independent blocks in
four pieces to lower peak intermediate tensor storage. Keep every spatial
position, FP32 weight, and channel in its original order. Do not retrain.

Offline build from the repository root, tested with Python 3.12.14:
  python -m pip install onnx==1.17.0 numpy==2.3.5 protobuf==5.29.3
  python scripts/prepare-photo-detector.py inference.onnx .local/detector.onnx
  cmp .local/detector.onnx dist/vendor/photo-scene-ocr/ppocrv5-mobile-det.onnx

Use inference.onnx from the pinned upstream revision:
https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d/inference.onnx
The build is not needed at runtime or during site deployment.
"""

import argparse
from copy import deepcopy
from hashlib import sha256
from pathlib import Path

import numpy as np
import onnx
from onnx import helper, numpy_helper

SOURCE = "a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d"
TILED = "e37426019953304348d63367363c7d4aac12f00dbb9227870d955ccb4684c6f5"
PARTS = 4


def require(condition, message):
    if not condition:
        raise ValueError(message)


def tile(model):
    graph = model.graph
    # Node numbers below always refer to the exact, hash-checked upstream graph.
    nodes = list(graph.node)
    original = {t.name: t for t in graph.initializer}
    partitions = {}

    def split_weight(index, axis, channels, suffix):
        tensor = original[nodes[index].input[1]]
        values = numpy_helper.to_array(tensor)
        require(values.dtype == np.float32 and values.shape[axis] == channels, tensor.name)
        graph.initializer.remove(tensor)
        names = [f"{tensor.name}_{suffix}{part}" for part in range(PARTS)]
        for name, piece in zip(names, np.split(values, PARTS, axis=axis), strict=True):
            graph.initializer.append(numpy_helper.from_array(piece, name))
        partitions[tensor.name] = (axis, names)
        return names

    def output(index):
        return nodes[index].output[0]

    # The 1×1 convolution still reads all 16 inputs. Its 32 outputs pass
    # independently through pointwise operations and a depthwise convolution.
    early = {}
    for index, axis in [(15, 0), (16, 1), (28, 0), (29, 1)]:
        early[nodes[index].input[1]] = split_weight(index, axis, 32, "part")
    stem = []
    for part in range(PARTS):
        names = {key: shards[part] for key, shards in early.items()}
        for index in range(15, 35):
            node = deepcopy(nodes[index])
            node.name += f"_part{part}"
            for slot, name in enumerate(node.input):
                node.input[slot] = names.get(name, name)
            names[output(index)] = f"{output(index)}_part{part}"
            node.output[0] = names[output(index)]
            if index == 28:
                groups = next(a for a in node.attribute if a.name == "group")
                require(groups.i == 32, "Expected a depthwise convolution")
                groups.i = 32 // PARTS
            stem.append(node)
    stem.append(helper.make_node("Concat", [f"{output(34)}_part{i}" for i in range(PARTS)],
                                 [output(34)], axis=1, name="reassemble"))

    # Feature pyramid: keep all pixels in each channel's global average.
    # Reassemble the 96 pooled channels *before* evaluating the shared gate.
    # The full-resolution features, gate and upsampled residual use matching
    # 24-channel partitions. The next 3×3 convolution sees all 96 channels.
    pyramid = []

    def blocks(index):
        return [f"{output(index)}_block{i}" for i in range(PARTS)]

    def emit(index, part, *inputs):
        node = deepcopy(nodes[index])
        node.name += f"_block{part}"
        node.input[:] = inputs
        node.output[0] = blocks(index)[part]
        pyramid.append(node)

    for part, weight in enumerate(split_weight(418, 0, 96, "block")):
        emit(418, part, nodes[418].input[0], weight)
        emit(419, part, blocks(418)[part])
    pyramid.append(helper.make_node("Concat", blocks(419), [output(419)], axis=1,
                                    name="pooled_all_channels"))
    pyramid.extend(nodes[420:428])
    pyramid.extend(nodes[432:438])
    for index in (427, 437):
        pyramid.append(helper.make_node("Split", [output(index)], blocks(index), axis=1,
                                        name=f"split_channels_{index}"))
    for part in range(PARTS):
        emit(428, part, blocks(418)[part], blocks(427)[part])
        emit(430, part, blocks(418)[part], blocks(428)[part])
        emit(438, part, blocks(437)[part], *nodes[438].input[1:])
        emit(439, part, blocks(430)[part], blocks(438)[part])
    pyramid.append(helper.make_node("Concat", blocks(439), [output(440)], axis=1,
                                    name="all_fused_channels"))

    del graph.node[:]
    graph.node.extend(nodes[:15] + stem + nodes[35:418] + pyramid + nodes[441:])
    removed = {output(i) for i in [*range(15, 34), 418, 428, 429, 430, 431, 438, 439]}
    for info in list(graph.value_info):
        if info.name in removed:
            graph.value_info.remove(info)

    # Verify both channel joins and every original, unchanged operation.
    by_name = {node.name: node for node in graph.node}
    require(len(by_name) == len(graph.node), "Repeated node name")
    replaced = {*range(15, 35), 418, 419, *range(428, 432), 438, 439, 440}
    for index, node in enumerate(nodes):
        if index not in replaced:
            require(by_name[node.name] == node, node.name)
    for name, last, target, suffix in [
        ("reassemble", 34, 34, "part"),
        ("pooled_all_channels", 419, 419, "block"),
        ("all_fused_channels", 439, 440, "block"),
    ]:
        concat = by_name[name]
        inputs = [f"{output(last)}_{suffix}{i}" for i in range(PARTS)]
        require(concat.op_type == "Concat" and list(concat.input) == inputs and
                list(concat.output) == [output(target)] and
                helper.get_node_attr_value(concat, "axis") == 1, name)

    # Reconstruct each split initializer from the graph we actually ship.
    remaining = {t.name: t for t in graph.initializer}
    for key, tensor in original.items():
        if key in partitions:
            axis, names = partitions[key]
            pieces = [numpy_helper.to_array(remaining.pop(name)) for name in names]
            restored = np.concatenate(pieces, axis=axis)
            require(list(restored.shape) == list(tensor.dims) and
                    restored.tobytes() == numpy_helper.to_array(tensor).tobytes(), key)
        else:
            require(remaining.pop(key) == tensor, key)
    require(not remaining, "Unexpected initializers")
    onnx.checker.check_model(model)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    source = args.source.read_bytes()
    require(sha256(source).hexdigest() == SOURCE, "Expected pinned PaddlePaddle source")
    model = onnx.load_from_string(source)
    tile(model)
    result = model.SerializeToString()
    require(sha256(result).hexdigest() == TILED, "Unexpected tiled model bytes")
    require(args.destination.resolve() != args.source.resolve(), "Use a separate output file")
    args.destination.write_bytes(result)


if __name__ == "__main__":
    main()
