#!/usr/bin/with-contenv bashio

set -e

echo "-------------------------------------------"
echo " Starting Unified Scheduler Add-on..."
echo "-------------------------------------------"

SCHEDULES_DIR=$(bashio::config 'schedule_file_path' '/data/schedules')
export SCHEDULES_DIR

bashio::log.info "Using schedules directory: ${SCHEDULES_DIR}"

# --- Token Check using Environment Variable ---
if bashio::var.has_value "${SUPERVISOR_TOKEN}"; then
    bashio::log.info "Supervisor token available (checked via env var): Yes"
else
    bashio::log.info "Supervisor token available (checked via env var): No"
fi

bashio::log.info "Home Assistant API URL: http://supervisor/core/api"

mkdir -p "${SCHEDULES_DIR}" ||
    bashio::exit.nok "Failed to create schedules directory"

bashio::log.info "Starting Python backend..."

exec python3 -u /app/main.py
