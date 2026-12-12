import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from firmware_artifacts import MAX_OTA_IMAGE_SIZE, publish_firmware


class FirmwareArtifactsTests(unittest.TestCase):
    def test_publishes_channel_binary_and_matching_manifest(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            build = root / ".pio" / "build" / "chiko_main"
            build.mkdir(parents=True)
            image = b"chiko firmware image"
            (build / "firmware.bin").write_bytes(image)

            manifest = publish_firmware(root, build, "b", "b202612100001")

            firmware_dir = root / "WebServer" / "public" / "firmware" / "beta"
            self.assertEqual((firmware_dir / "b202612100001.bin").read_bytes(), image)
            self.assertEqual(json.loads((firmware_dir / "manifest.json").read_text()), manifest)
            self.assertEqual(manifest["channel"], "beta")
            self.assertEqual(manifest["size"], len(image))
            self.assertEqual(manifest["sha256"], hashlib.sha256(image).hexdigest())

    def test_rejects_images_larger_than_the_ota_app_partition(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            build = root / "build"
            build.mkdir()
            with (build / "firmware.bin").open("wb") as image:
                image.truncate(MAX_OTA_IMAGE_SIZE + 1)

            with self.assertRaisesRegex(ValueError, "OTA app partition"):
                publish_firmware(root, build, "r", "r202612100001")

    def test_rejects_a_version_from_a_different_channel(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            build = root / "build"
            build.mkdir()
            (build / "firmware.bin").write_bytes(b"image")

            with self.assertRaisesRegex(ValueError, "does not match"):
                publish_firmware(root, build, "r", "b202612100001")

    def test_retains_five_images_and_writes_historical_manifests(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            firmware_dir = root / "WebServer" / "public" / "firmware" / "alpha"
            firmware_dir.mkdir(parents=True)
            for sequence in range(1, 8):
                version = "a20261210{:04d}".format(sequence)
                (firmware_dir / (version + ".bin")).write_bytes(
                    ("old firmware " + str(sequence)).encode())
            beta_dir = root / "WebServer" / "public" / "firmware" / "beta"
            beta_dir.mkdir(parents=True)
            for sequence in range(1, 8):
                version = "b20261210{:04d}".format(sequence)
                (beta_dir / (version + ".bin")).write_bytes(
                    ("beta firmware " + str(sequence)).encode())

            build = root / "build"
            build.mkdir()
            (build / "firmware.bin").write_bytes(b"new firmware")
            published = publish_firmware(root, build, "a", "a202612120001")

            retained = sorted(path.stem for path in firmware_dir.glob("*.bin"))
            self.assertEqual(len(retained), 5)
            self.assertIn(published["version"], retained)
            history = json.loads((firmware_dir / "history.json").read_text())
            self.assertEqual(len(history), 5)
            self.assertEqual(
                [item["version"] for item in history],
                sorted(retained, reverse=True),
            )
            for item in history:
                self.assertEqual(
                    json.loads((firmware_dir / (item["version"] + ".json")).read_text()),
                    item,
                )
            self.assertFalse((firmware_dir / "a202612100001.bin").exists())
            self.assertFalse((firmware_dir / "a202612100001.json").exists())
            self.assertEqual(len(list(beta_dir.glob("*.bin"))), 5)
            self.assertEqual(
                len(json.loads((beta_dir / "history.json").read_text())), 5)

    def test_build_hook_accepts_scons_keyword_arguments(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            build = root / ".pio" / "build" / "chiko_main"
            build.mkdir(parents=True)
            (build / "firmware.bin").write_bytes(b"firmware")
            (build / "chiko_build_version.h").write_text(
                '#define CHIKO_BUILD_VERSION "b202612100001"\n', encoding="utf-8")

            class BuildEnvironment:
                action = None

                def subst(self, value):
                    return {
                        "$PROJECT_DIR": str(root),
                        "$PIOENV": "chiko_main",
                        "$BUILD_DIR": str(build),
                    }[value]

                def IsCleanTarget(self):
                    return False

                def AddPostAction(self, target, action):
                    self.action = action

                def GetProjectOption(self, name):
                    self.asserted_option = name
                    return "b"

            build_env = BuildEnvironment()
            namespace = {"Import": lambda name: namespace.update(env=build_env)}
            hook = Path(__file__).resolve().parents[1] / "scripts" / "publish_firmware.py"
            exec(compile(hook.read_text(encoding="utf-8"), str(hook), "exec"), namespace)

            build_env.action(target=["firmware.bin"], source=["firmware.elf"], env=build_env)

            manifest = root / "WebServer" / "public" / "firmware" / "beta" / "manifest.json"
            self.assertTrue(manifest.is_file())
            self.assertEqual(build_env.asserted_option, "custom_release_channel")


if __name__ == "__main__":
    unittest.main()
