"""Offline companion contract tests. Mock ONNX inference; no listener/model download."""
import hashlib
import importlib.util
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace

SPEC = importlib.util.spec_from_file_location("local_segmentation", Path(__file__).parents[1] / "scripts/body-studio/local-segmentation.py")
companion = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(companion)


class LocalCompanionTests(unittest.TestCase):
    def test_missing_model_configuration_fails_closed(self):
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(ValueError, "model_configuration_required"):
                companion.load_engine()

    def test_wrong_digest_fails_before_runtime_import(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "fixture.onnx"
            path.write_bytes(b"fixture only")
            with patch.dict(os.environ, {"BODY_STUDIO_LOCAL_MODEL_PATH": str(path), "BODY_STUDIO_LOCAL_MODEL_SHA256": "0" * 64}, clear=True):
                with self.assertRaisesRegex(ValueError, "model_digest_mismatch"):
                    companion.load_engine()

    def test_mock_inference_png_mask_and_limits(self):
        import numpy as np
        import onnxruntime as ort
        from PIL import Image
        class FixtureSession:
            def get_inputs(self):
                return [SimpleNamespace(name="input", type="tensor(float)", shape=[1, 3, 320, 320])]
            def get_outputs(self):
                return [SimpleNamespace(name="mask")]
            def run(self, _outputs, inputs):
                self_input = inputs["input"]
                if self_input.dtype != np.float32 or self_input.shape != (1, 3, 320, 320):
                    raise AssertionError("invalid input tensor")
                return [np.linspace(0, 1, 320 * 320, dtype=np.float32).reshape(1, 1, 320, 320)]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "fixture.onnx"
            payload = b"fixture model only"
            path.write_bytes(payload)
            with patch.dict(os.environ, {"BODY_STUDIO_LOCAL_MODEL_PATH": str(path), "BODY_STUDIO_LOCAL_MODEL_SHA256": hashlib.sha256(payload).hexdigest()}, clear=True), patch.object(ort, "InferenceSession", return_value=FixtureSession()):
                segment, _image, _digest = companion.load_engine()
                source = io.BytesIO()
                Image.new("RGBA", (16, 9), (255, 0, 0, 128)).save(source, format="PNG")
                result = segment(source.getvalue())
                with Image.open(io.BytesIO(result)) as mask:
                    self.assertEqual(mask.mode, "L")
                    self.assertEqual(mask.size, (16, 9))
                    self.assertLess(mask.getpixel((0, 0)), mask.getpixel((15, 8)))
                for invalid in [b"not png", companion.PNG_SIGNATURE + bytes(companion.MAX_BYTES)]:
                    with self.assertRaises(ValueError):
                        segment(invalid)
                oversized = io.BytesIO()
                Image.new("L", (4000, 2001)).save(oversized, format="PNG")
                with self.assertRaises(Exception):
                    segment(oversized.getvalue())


if __name__ == "__main__":
    unittest.main()
