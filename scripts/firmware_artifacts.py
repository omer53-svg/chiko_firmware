import hashlib
import json
import os
import re
from pathlib import Path


CHANNEL_NAMES = {"a": "alpha", "b": "beta", "r": "release"}
MAX_OTA_IMAGE_SIZE = 0x330000
MAX_FIRMWARE_HISTORY = 5
VERSION_PATTERN = re.compile(r"^[abr][0-9]{12}$")


def _manifest_for_binary(channel_name, binary_path):
    version = binary_path.stem
    size = binary_path.stat().st_size
    if size <= 0 or size > MAX_OTA_IMAGE_SIZE:
        return None

    digest = hashlib.sha256()
    with binary_path.open("rb") as firmware_file:
        for block in iter(lambda: firmware_file.read(64 * 1024), b""):
            digest.update(block)
    return {
        "target": "chiko_main",
        "channel": channel_name,
        "version": version,
        "binary": binary_path.name,
        "size": size,
        "sha256": digest.hexdigest(),
    }


def _write_json(path, data):
    temporary_path = path.with_suffix(path.suffix + ".tmp")
    temporary_path.write_text(
        json.dumps(data, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary_path, path)


def _refresh_channel_history(channel_dir, channel, channel_name):
    binaries = sorted(
        (path for path in channel_dir.glob("*.bin")
         if VERSION_PATTERN.fullmatch(path.stem) and path.stem[0] == channel),
        key=lambda path: path.stem,
        reverse=True,
    )
    retained = binaries[:MAX_FIRMWARE_HISTORY]
    for old_binary in binaries[MAX_FIRMWARE_HISTORY:]:
        old_binary.unlink()
        old_manifest = old_binary.with_suffix(".json")
        if old_manifest.exists():
            old_manifest.unlink()

    history = []
    for binary in retained:
        manifest = _manifest_for_binary(channel_name, binary)
        if manifest is None:
            continue
        history.append(manifest)
        _write_json(binary.with_suffix(".json"), manifest)

    if history:
        _write_json(channel_dir / "manifest.json", history[0])
    _write_json(channel_dir / "history.json", history)
    return history


def publish_firmware(project_dir, build_dir, channel, version):
    channel_name = CHANNEL_NAMES.get(channel)
    if not channel_name:
        raise ValueError("Firmware channel must be alpha, beta, or release.")
    if not VERSION_PATTERN.fullmatch(version) or version[0] != channel:
        raise ValueError("Firmware version does not match its release channel.")

    source = Path(build_dir) / "firmware.bin"
    if not source.is_file():
        raise FileNotFoundError("PlatformIO did not produce firmware.bin.")
    size = source.stat().st_size
    if size <= 0 or size > MAX_OTA_IMAGE_SIZE:
        raise ValueError("Firmware image exceeds the OTA app partition size.")

    destination_dir = Path(project_dir) / "WebServer" / "public" / "firmware" / channel_name
    destination_dir.mkdir(parents=True, exist_ok=True)
    binary_name = version + ".bin"
    destination = destination_dir / binary_name
    temporary_binary = destination.with_suffix(".bin.tmp")
    with source.open("rb") as input_file, temporary_binary.open("wb") as output_file:
        for block in iter(lambda: input_file.read(64 * 1024), b""):
            output_file.write(block)
    os.replace(temporary_binary, destination)

    manifest = None
    firmware_root = Path(project_dir) / "WebServer" / "public" / "firmware"
    for channel_code, published_channel in CHANNEL_NAMES.items():
        published_dir = firmware_root / published_channel
        if not published_dir.is_dir():
            continue
        history = _refresh_channel_history(
            published_dir, channel_code, published_channel)
        if channel_code == channel:
            manifest = next(
                item for item in history if item["version"] == version)

    print("Published {} firmware to {}".format(version, destination))
    return manifest
