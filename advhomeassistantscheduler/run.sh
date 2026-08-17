#!/usr/bin/with-contenv bashio

set -e
echo "Your API key is: $SUPERVISOR_TOKEN" # We know this works

echo "-------------------------------------------"
echo " Starting Unified Scheduler Add-on..."
echo "-------------------------------------------"

SCHEDULE_FILE=$(bashio::config 'schedule_file_path' '/data/schedules.json')
export SCHEDULE_FILE

bashio::log.info "Using schedule file: ${SCHEDULE_FILE}"

# --- Token Check using Environment Variable ---
# Check if the SUPERVISOR_TOKEN environment variable has a value
if bashio::var.has_value "${SUPERVISOR_TOKEN}"; then
    bashio::log.info "Supervisor token available (checked via env var): Yes"
    # If your Python script needs the token, you can export it again (optional, already exported by Supervisor)
    # export SUPERVISOR_TOKEN
else
    bashio::log.info "Supervisor token available (checked via env var): No"
    # You might want to log a warning or exit if the token is essential
    # bashio::log.warning "SUPERVISOR_TOKEN environment variable not found!"
    # bashio::exit.nok "Missing required Supervisor token"
fi
# --- End Token Check ---

bashio::log.info "Home Assistant API URL: http://supervisor/core/api"

mkdir -p "$(dirname "${SCHEDULE_FILE}")" ||
    bashio::exit.nok "Failed to create directory for schedule file"
touch "${SCHEDULE_FILE}" ||
    bashio::exit.nok "Failed to touch schedule file"

bashio::log.info "Starting Python backend..."

# Your Python script can access the token using os.environ.get('SUPERVISOR_TOKEN')
exec python3 -u /app/main.py
