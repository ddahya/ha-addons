"""Shared constants, logging, locks, caches, and HTTP session for Advance Scheduler."""
import sys
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(line_buffering=True)
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(line_buffering=True)

import os
import re
import socket
import logging
import threading
import collections
import ipaddress
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import requests
import urllib3
from requests.adapters import HTTPAdapter

LOG_LEVEL = logging.INFO
logging.basicConfig(
    level=LOG_LEVEL,
    format="%(asctime)s - %(levelname)s - %(message)s",
    stream=sys.stdout,
)
log = logging.getLogger("scheduler_unified")


class MemoryLogHandler(logging.Handler):
    def __init__(self, capacity=300):
        super().__init__()
        self.buffer = collections.deque(maxlen=capacity)

    def emit(self, record):
        try:
            msg = self.format(record)
            self.buffer.append({
                "time": datetime.now().isoformat(),
                "level": record.levelname,
                "message": msg,
            })
        except Exception:
            pass


log_memory_handler = MemoryLogHandler()
log_memory_handler.setFormatter(logging.Formatter("%(asctime)s - %(levelname)s - %(message)s"))
log.addHandler(log_memory_handler)

OPTIONS_FILE = "/data/options.json"
DEFAULT_DATA_DIR = "/data/schedules"
DEFERRED_GUARD_TTL_SECONDS = 12 * 3600
MAX_TRACES_PER_SCHEDULE = 25
VALID_SCHEDULE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
FILE_WRITE_LOCK = threading.RLock()

RUNTIME_STATE = {}
RUNTIME_STATE_LOCK = threading.RLock()

TRACE_HISTORY = {}
TRACE_LOCK = threading.RLock()

def _detect_supervisor_socket():
    """Return the Supervisor Unix domain socket path if mounted in the container."""
    candidates = []
    env_sock = (os.environ.get("SUPERVISOR_SOCKET") or "").strip()
    if env_sock:
        candidates.append(env_sock)
    candidates.extend([
        "/run/supervisor/supervisor.sock",
        "/run/supervisor.sock",
        "/run/supervisor/api.sock",
    ])
    for cand in candidates:
        if cand and os.path.exists(cand):
            return cand
    return None


class _UnixHTTPConnection(urllib3.connection.HTTPConnection):
    def __init__(self, host, socket_path, **kwargs):
        super().__init__(host, **kwargs)
        self._socket_path = socket_path

    def connect(self):
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.settimeout(self.timeout)
        sock.connect(self._socket_path)
        self.sock = sock


class _UnixHTTPConnectionPool(urllib3.connectionpool.HTTPConnectionPool):
    def __init__(self, host, socket_path, **kwargs):
        self._socket_path = socket_path
        super().__init__(host, **kwargs)

    def _new_conn(self):
        timeout = self.timeout.connect_timeout if hasattr(self.timeout, "connect_timeout") else self.timeout
        return _UnixHTTPConnection(self.host, self._socket_path, timeout=timeout)


class UnixSocketHTTPAdapter(HTTPAdapter):
    def __init__(self, socket_path, **kwargs):
        self._socket_path = socket_path
        self._unix_pool = _UnixHTTPConnectionPool(
            "supervisor",
            socket_path,
            maxsize=kwargs.get("pool_maxsize", 20),
        )
        super().__init__(**kwargs)

    def get_connection_with_tls_context(self, request, verify, proxies=None, cert=None):
        return self._unix_pool

    def get_connection(self, url, proxies=None):
        return self._unix_pool


SUPERVISOR_TOKEN = os.environ.get("SUPERVISOR_TOKEN")
SUPERVISOR_SOCKET_PATH = _detect_supervisor_socket()
HA_BASE_URL = "http://supervisor/core/api"
HA_HEADERS = {
    "content-type": "application/json",
}
if SUPERVISOR_TOKEN:
    HA_HEADERS["Authorization"] = f"Bearer {SUPERVISOR_TOKEN}"

HA_SESSION = requests.Session()
_ha_adapter = HTTPAdapter(pool_connections=10, pool_maxsize=20)
HA_SESSION.mount("http://", _ha_adapter)
HA_SESSION.mount("https://", _ha_adapter)
if SUPERVISOR_SOCKET_PATH and hasattr(socket, "AF_UNIX"):
    _unix_adapter = UnixSocketHTTPAdapter(SUPERVISOR_SOCKET_PATH, pool_connections=10, pool_maxsize=20)
    HA_SESSION.mount("http://supervisor", _unix_adapter)
HA_SESSION.headers.update(HA_HEADERS)

ENTITY_STATE_CACHE = {}
ENTITY_CACHE_LOCK = threading.RLock()
ENTITY_CACHE_READY = False

WS_SEND_LOCK = threading.RLock()
EVENT_EXECUTOR = ThreadPoolExecutor(max_workers=12, thread_name_prefix="adv-evt")

ALLOWED_INTERNAL_NETS = (
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("172.30.32.0/23"),
)

LAST_CHECK_UTC = datetime.now(timezone.utc) - timedelta(minutes=1)
LAST_EXECUTED_MINUTE = None
SUN_ATTRS = {}
LIVE_SOLAR_ELEVATION = None
SUN_LOCK = threading.RLock()
SUN_LAST_REFRESH_LOCAL_DATE = None
WARNED_TRIGGERS = set()

ha_ws = None
ha_ws_id = 1
ha_subscriptions = {}
event_buffers = {}

SCHEDULES_CACHE = {}
CACHE_LOCK = threading.RLock()

LAST_TRIGGERED_TIMESTAMPS = {}
COOLDOWN_LOCK = threading.RLock()

LAST_INTERVAL_RUN = {}
INTERVAL_LOCK = threading.RLock()

ACTIVE_AUTO_OFF_TIMERS = {}
TIMER_LOCK = threading.RLock()

ACTIVE_REPEAT_NOTIF_TIMERS = {}
REPEAT_NOTIF_LOCK = threading.RLock()

DEFERRED_GUARD_QUEUE = {}
GUARD_QUEUE_LOCK = threading.RLock()

PENDING_TRIGGER_TIMERS = {}
PENDING_TRIGGER_LOCK = threading.RLock()
PERSISTED_TIMERS_LOCK = threading.RLock()
PERSISTED_TIMER_MAX_AGE_SECONDS = 24 * 3600

SCHEDULER_LAST_COMMANDED = {}
SCHEDULER_CMD_LOCK = threading.RLock()

SOLAR_ELEVATION_FIRED_TODAY = set()
SOLAR_ELEVATION_LOCK = threading.RLock()

RESOLVED_WORKDAY_CACHE = {}
WARNED_WORKDAY_SENSORS = set()

CONDITION_MET_SINCE = {}
CONDITION_MET_LOCK = threading.RLock()

HOME_SETTINGS = None

UI_BUILD_DIR = "/app/frontend"
