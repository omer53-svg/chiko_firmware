import json
import os
import re
import tempfile
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path


_MAX_DAILY_COUNTER = 9999
_LOCK_TIMEOUT_SECONDS = 120


def _local_counter_file():
    if os.name == "nt":
        root = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
    else:
        root = Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local" / "state"))
    return root / "ChikoBot" / "firmware_build_counter.json"


@contextmanager
def _counter_lock(lock_path):
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with lock_path.open("a+b") as lock_file:
        if os.name == "nt":
            import msvcrt

            lock_file.seek(0, os.SEEK_END)
            if lock_file.tell() == 0:
                lock_file.write(b"\0")
                lock_file.flush()
            deadline = time.monotonic() + _LOCK_TIMEOUT_SECONDS
            while True:
                lock_file.seek(0)
                try:
                    msvcrt.locking(lock_file.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError as error:
                    if time.monotonic() >= deadline:
                        raise RuntimeError("Timed out waiting for the local firmware counter.") from error
                    time.sleep(0.05)
            try:
                yield
            finally:
                lock_file.seek(0)
                msvcrt.locking(lock_file.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)


def _read_counter_state(path):
    try:
        state = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as error:
        raise RuntimeError("The local firmware counter file is unreadable or invalid.") from error

    if type(state) is not dict:
        raise RuntimeError("The local firmware counter file is invalid.")
    for day, count in state.items():
        if not re.fullmatch(r"[0-9]{8}", day) or type(count) is not int \
                or count < 0 or count > _MAX_DAILY_COUNTER:
            raise RuntimeError("The local firmware counter file is invalid.")
    return state


def _write_counter_state(path, state):
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(
                mode="w", encoding="utf-8", dir=str(path.parent),
                prefix=path.name + ".", suffix=".tmp", delete=False) as temporary:
            temporary_path = Path(temporary.name)
            json.dump(state, temporary, sort_keys=True)
            temporary.write("\n")
            temporary.flush()
            os.fsync(temporary.fileno())
        os.replace(str(temporary_path), str(path))
    except OSError as error:
        raise RuntimeError("Could not save the local firmware counter.") from error
    finally:
        if temporary_path and temporary_path.exists():
            temporary_path.unlink()


def allocate_version(channel, day=None):
    if channel not in ("a", "b", "r"):
        raise ValueError("custom_release_channel must be a, b, or r.")

    date_text = (day or datetime.now(timezone.utc).date()).strftime("%Y%m%d")
    counter_file = _local_counter_file()
    lock_file = counter_file.with_name(counter_file.name + ".lock")
    counter_file.parent.mkdir(parents=True, exist_ok=True)

    with _counter_lock(lock_file):
        state = _read_counter_state(counter_file)
        current_count = state.get(date_text, 0)
        if current_count >= _MAX_DAILY_COUNTER:
            raise RuntimeError(
                "The local firmware counter has reached 9999 for " + date_text + ".")
        next_count = current_count + 1
        state[date_text] = next_count
        _write_counter_state(counter_file, state)

    return "{}{}{:04d}".format(channel, date_text, next_count)
