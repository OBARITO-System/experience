import importlib.util
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).with_name("train.py")
SPEC = importlib.util.spec_from_file_location("obarito_wakeword_train", SCRIPT)
TRAIN = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(TRAIN)


class WakeWordPipelineTest(unittest.TestCase):
    def test_synthetic_fixture_pipeline_exports_streaming_onnx(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dataset = root / "dataset"
            model = root / "obarito.onnx"
            TRAIN.synth(dataset, count=4)
            report = TRAIN.validate(dataset)
            self.assertTrue(report["ok"])
            TRAIN.train(dataset, model)
            self.assertTrue(model.exists())
            self.assertGreater(model.stat().st_size, 0)

            import onnxruntime as ort
            session = ort.InferenceSession(str(model), providers=["CPUExecutionProvider"])
            inputs = {value.name: value.shape for value in session.get_inputs()}
            outputs = {value.name: value.shape for value in session.get_outputs()}
            self.assertIn("chunk", inputs)
            self.assertIn("state", inputs)
            self.assertIn("score", outputs)
            self.assertIn("state_out", outputs)


if __name__ == "__main__":
    unittest.main()
