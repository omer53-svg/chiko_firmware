import concurrent.futures
import datetime
import json
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "scripts"))
import build_version


class BuildVersionTest(unittest.TestCase):
    def test_daily_counter_is_persistent_and_shared_across_channels(self):
        day = datetime.date(2026, 12, 12)
        with tempfile.TemporaryDirectory() as directory:
            counter_file = pathlib.Path(directory) / "firmware_build_counter.json"
            with mock.patch.object(build_version, "_local_counter_file", return_value=counter_file):
                versions = [
                    build_version.allocate_version("b", day),
                    build_version.allocate_version("r", day),
                    build_version.allocate_version("a", day),
                ]

        self.assertEqual(versions, [
            "b202612120001", "r202612120002", "a202612120003",
        ])

    def test_new_day_starts_at_one_and_preserves_prior_days(self):
        with tempfile.TemporaryDirectory() as directory:
            counter_file = pathlib.Path(directory) / "firmware_build_counter.json"
            with mock.patch.object(build_version, "_local_counter_file", return_value=counter_file):
                first = build_version.allocate_version("b", datetime.date(2026, 12, 11))
                second = build_version.allocate_version("b", datetime.date(2026, 12, 12))

            state = json.loads(counter_file.read_text(encoding="utf-8"))

        self.assertEqual(first, "b202612110001")
        self.assertEqual(second, "b202612120001")
        self.assertEqual(state, {"20261211": 1, "20261212": 1})

    def test_concurrent_builds_get_unique_local_versions(self):
        day = datetime.date(2026, 12, 12)
        with tempfile.TemporaryDirectory() as directory:
            counter_file = pathlib.Path(directory) / "firmware_build_counter.json"
            with mock.patch.object(build_version, "_local_counter_file", return_value=counter_file):
                with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
                    versions = list(executor.map(
                        lambda _: build_version.allocate_version("b", day), range(8)))

        self.assertEqual(sorted(versions), [
            "b202612120001", "b202612120002", "b202612120003", "b202612120004",
            "b202612120005", "b202612120006", "b202612120007", "b202612120008",
        ])

    def test_invalid_counter_file_fails_without_resetting(self):
        with tempfile.TemporaryDirectory() as directory:
            counter_file = pathlib.Path(directory) / "firmware_build_counter.json"
            counter_file.write_text("{invalid", encoding="utf-8")
            with mock.patch.object(build_version, "_local_counter_file", return_value=counter_file):
                with self.assertRaisesRegex(RuntimeError, "unreadable or invalid"):
                    build_version.allocate_version("b", datetime.date(2026, 12, 12))
            self.assertEqual(counter_file.read_text(encoding="utf-8"), "{invalid")

    def test_daily_counter_overflow_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            counter_file = pathlib.Path(directory) / "firmware_build_counter.json"
            counter_file.write_text(
                json.dumps({"20261212": 9999}), encoding="utf-8")
            with mock.patch.object(build_version, "_local_counter_file", return_value=counter_file):
                with self.assertRaisesRegex(RuntimeError, "reached 9999"):
                    build_version.allocate_version("b", datetime.date(2026, 12, 12))

    def test_invalid_channel_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "custom_release_channel"):
            build_version.allocate_version("x")


if __name__ == "__main__":
    unittest.main()
