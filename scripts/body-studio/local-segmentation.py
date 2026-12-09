"""Optional operator-started u2netp companion. No downloads, subprocesses or disk image storage."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sys
import time
import warnings
from http.server import BaseHTTPRequestHandler, HTTPServer

MAX_BYTES = 10 * 1024 * 1024
MAX_PIXELS = 8_000_000
MAX_MODEL_BYTES = 64 * 1024 * 1024
ADDRESS = ("127.0.0.1", 8199)
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def load_engine():
    """Validate operator-supplied immutable model bytes before opening a listener."""
    configured = os.environ.get("BODY_STUDIO_LOCAL_MODEL_PATH", "")
    expected = os.environ.get("BODY_STUDIO_LOCAL_MODEL_SHA256", "").lower()
    if not configured or not re.fullmatch(r"[0-9a-f]{64}", expected):
        raise ValueError("model_configuration_required")
    path = Path(configured)
    if not path.is_absolute() or not path.is_file() or path.stat().st_size > MAX_MODEL_BYTES:
        raise ValueError("model_file_invalid")
    model_bytes = path.read_bytes()
    if not model_bytes or len(model_bytes) > MAX_MODEL_BYTES or hashlib.sha256(model_bytes).hexdigest() != expected:
        raise ValueError("model_digest_mismatch")
    import numpy as np
    import onnxruntime as ort
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    warnings.simplefilter("error", Image.DecompressionBombWarning)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    options.log_severity_level = 4
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    session = ort.InferenceSession(model_bytes, sess_options=options, providers=["CPUExecutionProvider"])
    inputs = session.get_inputs()
    if len(inputs) != 1 or inputs[0].type != "tensor(float)" or inputs[0].shape != [1, 3, 320, 320]:
        raise ValueError("unsupported_model_contract")
    if not session.get_outputs():
        raise ValueError("unsupported_model_contract")

    def segment(payload):
        if not payload.startswith(PNG_SIGNATURE) or not 0 < len(payload) <= MAX_BYTES:
            raise ValueError("invalid_png")
        with Image.open(io.BytesIO(payload)) as source:
            if source.format != "PNG" or getattr(source, "n_frames", 1) != 1:
                raise ValueError("invalid_png")
            width, height = source.size
            if width < 1 or height < 1 or width * height > MAX_PIXELS:
                raise ValueError("image_dimensions_exceeded")
            source.load()
            rgb = source.convert("RGB").resize((320, 320), Image.Resampling.LANCZOS)
            values = np.asarray(rgb, dtype=np.float32)
            values /= max(float(values.max()), 1e-6)
            values = (values - np.array([.485, .456, .406], dtype=np.float32)) / np.array([.229, .224, .225], dtype=np.float32)
            tensor = np.expand_dims(values.transpose(2, 0, 1), 0).astype(np.float32)
            prediction = np.asarray(session.run(None, {inputs[0].name: tensor})[0])
            if prediction.shape != (1, 1, 320, 320) or not np.isfinite(prediction).all():
                raise ValueError("invalid_model_output")
            prediction = prediction[0, 0]
            low, high = float(prediction.min()), float(prediction.max())
            # Uniform predictions are ambiguous; keep all pixels for artist review.
            normalized = np.ones_like(prediction) if high - low < 1e-6 else (prediction - low) / (high - low)
            mask = Image.fromarray(np.rint(normalized.clip(0, 1) * 255).astype("uint8")).resize((width, height), Image.Resampling.LANCZOS)
            output = io.BytesIO()
            mask.save(output, format="PNG")
            result = output.getvalue()
            if len(result) > MAX_BYTES:
                raise ValueError("output_size_exceeded")
            return result

    return segment, Image, expected


class LocalServer(HTTPServer):
    # Single request/inference at a time; no ThreadingMixIn or unbounded workers.
    request_queue_size = 1
    allow_reuse_address = False
    def handle_error(self, request, client_address):
        # Never emit request bytes, private images, paths, or exception tracebacks.
        return


def handler_for(segment):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.0"
        server_version = "BodyStudioLocal/1"
        sys_version = ""
        def setup(self):
            super().setup()
            self.connection.settimeout(10)
        def log_message(self, *_args):
            return
        def respond(self, status, payload, content_type="application/json"):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(payload)
        def guard(self):
            if self.headers.get("Host") != "127.0.0.1:8199" or self.headers.get("Origin") is not None:
                self.respond(403, b'{"error":"local_server_only"}')
                return False
            return True
        def do_GET(self):
            if not self.guard():
                return
            if self.path != "/health":
                self.respond(404, b'{"error":"not_found"}')
                return
            self.respond(200, b'{"ready":true}')
        def do_POST(self):
            if not self.guard():
                return
            if self.path != "/segment":
                self.respond(404, b'{"error":"not_found"}')
                return
            length = self.headers.get("Content-Length", "")
            if self.headers.get("Transfer-Encoding") or not re.fullmatch(r"[0-9]{1,9}", length):
                self.respond(400, b'{"error":"invalid_length"}')
                return
            if not 0 < int(length) <= MAX_BYTES:
                self.respond(413, b'{"error":"image_size_exceeded"}')
                return
            if self.headers.get("Content-Type") != "image/png" or self.headers.get("Content-Encoding"):
                self.respond(415, b'{"error":"png_required"}')
                return
            try:
                payload = self.rfile.read(int(length))
                if len(payload) != int(length):
                    raise ValueError("truncated_input")
                result = segment(payload)
            except Exception:
                self.respond(422, b'{"error":"segmentation_failed"}')
                return
            self.respond(200, result, "image/png")
    return Handler


def main():
    parser = argparse.ArgumentParser(description="Optional loopback-only u2netp mask inference")
    parser.add_argument("--probe", action="store_true", help="Run synthetic local CPU inference without listening")
    args = parser.parse_args()
    try:
        segment, Image, digest = load_engine()
        if args.probe:
            sample = io.BytesIO()
            Image.new("RGB", (320, 320), (127, 127, 127)).save(sample, format="PNG")
            started = time.monotonic()
            result = segment(sample.getvalue())
            with Image.open(io.BytesIO(result)) as mask:
                if mask.mode != "L" or mask.size != (320, 320):
                    raise ValueError("invalid_probe_mask")
            print(json.dumps({"probe": "passed", "model_sha256": digest, "provider": "CPUExecutionProvider", "seconds": round(time.monotonic() - started, 3)}))
            return 0
        if os.environ.get("BODY_STUDIO_LOCAL_HARDWARE_PROBE_APPROVED") != "1":
            raise ValueError("operator_hardware_probe_required")
        server = LocalServer(ADDRESS, handler_for(segment))
    except Exception:
        # Deliberately bounded categories; imports/ONNX errors may contain private paths.
        print('{"ready":false,"error":"local_preflight_failed"}', file=sys.stderr)
        return 1
    print('{"ready":true,"model":"u2netp","listen":"127.0.0.1:8199"}', flush=True)
    try:
        server.serve_forever(poll_interval=.5)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
