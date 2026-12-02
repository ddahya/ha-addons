"""Shared constants, logging, locks, caches, and HTTP session for Advance Scheduler."""
import sys
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(line_buffering=True)
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(line_buffering=True)

import os
import re
import logging
import threading
import collections
import ipaddress
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import requests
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

SUPERVISOR_TOKEN = os.environ.get("SUPERVISOR_TOKEN")
HA_BASE_URL = "http://supervisor/core/api"
HA_HEADERS = {
    "Authorization": f"Bearer {SUPERVISOR_TOKEN}" if SUPERVISOR_TOKEN else "",
    "content-type": "application/json",
}

HA_SESSION = requests.Session()
_ha_adapter = HTTPAdapter(pool_connections=10, pool_maxsize=20)
HA_SESSION.mount("http://", _ha_adapter)
HA_SESSION.mount("https://", _ha_adapter)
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

SOLAR_ELEVATION_FIRED_TODAY = set()
SOLAR_ELEVATION_LOCK = threading.RLock()

RESOLVED_WORKDAY_CACHE = {}
WARNED_WORKDAY_SENSORS = set()

CONDITION_MET_SINCE = {}
CONDITION_MET_LOCK = threading.RLock()

UI_BUILD_DIR = "/app/frontend"
