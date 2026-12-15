#!/usr/bin/env sh
# Install and start the local Kev decision server (macOS LaunchAgent; Linux/WSL background process).
#
# Mirrors `packages/app/src/services/gateway-daemon.ts`:
#   - macOS-only (`gui/$UID` launchd domain, `RunAtLoad` + `KeepAlive`, `ThrottleInterval: 10`)
#   - Captures PATH at install time so `uv` / Python work under launchd's minimal environment
#   - Atomic plist write, byte-comparison no-op, bootout -> wait-for-unload -> bootstrap (1 retry),
#     and rollback on failed update
#
# Usage:
#   ./scripts/install-kev.sh                # install ~/tools/kev and start it on :8008
#   ./scripts/install-kev.sh --uninstall    # unload and remove the LaunchAgent plist
#
# Overrides:
#   KEV_DIR     checkout directory         (default: ~/tools/kev)
#   KEV_REPO    git clone URL              (default: https://github.com/jaredpalmer/kev.git)
#   KEV_RUN     model / run id             (default: jaredpalmer/kev-0.8b@v1.0)
#   KEV_HOST    bind host                  (default: 127.0.0.1)
#   KEV_PORT    bind port                  (default: 8008)
#   KEV_LABEL   launchd label              (default: ai.gobing.kev.serve)
#   KEV_UPDATE  1 to git pull if present   (default: 0)
#   KEV_BASE_URL  reuse an existing endpoint (default: http://127.0.0.1:8008)
set -eu

KEV_DIR="${KEV_DIR:-${HOME}/tools/kev}"
KEV_REPO="${KEV_REPO:-https://github.com/jaredpalmer/kev.git}"
KEV_RUN="${KEV_RUN:-jaredpalmer/kev-0.8b@v1.0}"
KEV_HOST="${KEV_HOST:-127.0.0.1}"
KEV_PORT="${KEV_PORT:-8008}"
KEV_LABEL="${KEV_LABEL:-ai.gobing.kev.serve}"
KEV_UPDATE="${KEV_UPDATE:-0}"
os=$(uname -s)
local_url="http://${KEV_HOST}:${KEV_PORT}"
endpoint="${KEV_BASE_URL:-${local_url}}"
endpoint="${endpoint%/}"
endpoint="${endpoint%/v1}"
PATH="${PATH}:${HOME}/.local/bin"
export PATH

UID_NUM="$(id -u)"
PLIST_DIR="${HOME}/Library/LaunchAgents"
PLIST_PATH="${PLIST_DIR}/${KEV_LABEL}.plist"
if [ "${os}" = Darwin ]; then
    LOG_DIR="${HOME}/Library/Logs/spur"
else
    LOG_DIR="${XDG_STATE_HOME:-${HOME}/.local/state}/spur"
fi
OUT_LOG="${LOG_DIR}/kev.out.log"
ERR_LOG="${LOG_DIR}/kev.err.log"

err() {
    printf 'install-kev: %s\n' "$1" >&2
    exit 1
}

info() {
    printf 'install-kev: %s\n' "$1"
}

xml_escape() {
    printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g'
}

assert_macos() {
    os="$(uname -s)"
    if [ "${os}" != 'Darwin' ]; then
        err "Kev LaunchAgent is macOS-only (detected ${os}). Run 'uv run --extra serve --no-dev python -m kev.serve --host ${KEV_HOST} --port ${KEV_PORT}' under your own supervisor instead."
    fi
}

is_loaded() {
    launchctl print "gui/${UID_NUM}/${KEV_LABEL}" >/dev/null 2>&1
}

wait_for_unload() {
    attempts=0
    while [ "${attempts}" -lt 40 ]; do
        if ! is_loaded; then
            return 0
        fi
        sleep 0.05
        attempts=$((attempts + 1))
    done
    return 1
}

uninstall_agent() {
    assert_macos
    if is_loaded; then
        info "unloading gui/${UID_NUM}/${KEV_LABEL}"
        launchctl bootout "gui/${UID_NUM}/${KEV_LABEL}" >/dev/null 2>&1 || true
        wait_for_unload || true
    fi
    if [ -f "${PLIST_PATH}" ]; then
        rm -f "${PLIST_PATH}"
        info "removed ${PLIST_PATH}"
    else
        info "LaunchAgent not installed (${PLIST_PATH} absent)"
    fi
    exit 0
}

case "${1:-}" in
    --uninstall)
        uninstall_agent
        ;;
    -h|--help)
        sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'
        exit 0
        ;;
    '')
        ;;
    *)
        err "unknown argument: $1 (try --help or --uninstall)"
        ;;
esac

command -v curl >/dev/null 2>&1 || err 'curl is required'
ready() {
    # Feed the header on stdin so the key stays out of process arguments and logs.
    if [ -n "${KEV_API_KEY:-}" ]; then
        printf 'Authorization: Bearer %s\n' "${KEV_API_KEY}" |
            curl -fsS --proto '=http,https' --max-time 3 -H @- -- "${endpoint}/v1/models" >/dev/null 2>&1
    else
        curl -fsS --proto '=http,https' --max-time 3 -- "${endpoint}/v1/models" >/dev/null 2>&1
    fi
}

if ready && { [ "${KEV_UPDATE}" != '1' ] || [ "${endpoint}" != "${local_url}" ]; }; then
    info 'reusing an available Kev endpoint'
    exit 0
fi
[ "${endpoint}" = "${local_url}" ] || err 'KEV_BASE_URL is unavailable; check the configured endpoint and credentials'

case "${os}" in
    Darwin) command -v launchctl >/dev/null 2>&1 || err 'launchctl is required' ;;
    Linux) command -v flock >/dev/null 2>&1 || err 'flock from util-linux is required' ;;
    *) err "unsupported OS: ${os} (use macOS, Linux or WSL)" ;;
esac

command -v git >/dev/null 2>&1 || err 'git is required on PATH'
if ! command -v uv >/dev/null 2>&1; then
    info 'installing uv from Astral into ~/.local/bin'
    uv_script=$(mktemp)
    trap 'rm -f "${uv_script}"' EXIT
    curl -fsSL https://astral.sh/uv/install.sh -o "${uv_script}"
    UV_UNMANAGED_INSTALL="${HOME}/.local/bin" sh "${uv_script}"
    rm -f "${uv_script}"
    trap - EXIT
fi
UV_BIN=$(command -v uv) || err 'uv is required on PATH'

# Refuse to clobber a foreign process already listening on KEV_PORT.
if command -v lsof >/dev/null 2>&1; then
    existing_pid="$(lsof -nP -t -iTCP:"${KEV_PORT}" -sTCP:LISTEN 2>/dev/null | head -n 1 || true)"
    if [ -n "${existing_pid}" ]; then
        existing_cmd="$(ps -p "${existing_pid}" -o command= 2>/dev/null || true)"
        case "${existing_cmd}" in
            *kev.serve*) ;;
            *) err "port ${KEV_PORT} is already in use by PID ${existing_pid} (${existing_cmd}). Stop it or set KEV_PORT." ;;
        esac
    fi
fi

# 1. Install or update the Kev checkout in KEV_DIR.
if [ -d "${KEV_DIR}/.git" ]; then
    if [ "${KEV_UPDATE}" = '1' ]; then
        info "updating ${KEV_DIR}"
        if ! git -C "${KEV_DIR}" pull --ff-only; then
            info "warning: git pull --ff-only skipped or failed; continuing with existing checkout"
        fi
    else
        info "using existing checkout at ${KEV_DIR} (KEV_UPDATE=0)"
    fi
elif [ -e "${KEV_DIR}" ]; then
    err "${KEV_DIR} exists and is not a git repository"
else
    info "cloning ${KEV_REPO} -> ${KEV_DIR}"
    mkdir -p "$(dirname "${KEV_DIR}")"
    if [ "${KEV_REPO}" = 'https://github.com/jaredpalmer/kev.git' ]; then
        git clone --branch kev-1.0 --depth 1 -- "${KEV_REPO}" "${KEV_DIR}"
    else
        git clone -- "${KEV_REPO}" "${KEV_DIR}"
    fi
fi

[ -f "${KEV_DIR}/pyproject.toml" ] || err "${KEV_DIR}/pyproject.toml not found"

info "syncing Python environment (uv sync --extra serve --no-dev)"
(cd "${KEV_DIR}" && "${UV_BIN}" sync --extra serve --no-dev)

wait_for_kev() {
    info 'waiting for Kev (first run downloads the model)'
    remaining=45
    while [ "${remaining}" -gt 0 ]; do
        if ready; then
            info 'Kev endpoint is ready'
            return
        fi
        sleep 1
        remaining=$((remaining - 1))
    done
    err "Kev did not become ready; inspect ${ERR_LOG} and retry setup"
}

if [ "${os}" = Linux ]; then
    mkdir -p "${LOG_DIR}"
    # The lock stays held by flock while Kev runs, including during a slow first model load.
    if flock -n "${LOG_DIR}/kev.lock" true; then
        (
            cd "${KEV_DIR}"
            nohup flock -n "${LOG_DIR}/kev.lock" "${UV_BIN}" run --extra serve --no-dev python -m kev.serve \
                --run "${KEV_RUN}" --fallback "${KEV_RUN}" --host "${KEV_HOST}" --port "${KEV_PORT}" \
                </dev/null >>"${OUT_LOG}" 2>>"${ERR_LOG}" &
        )
    fi
    wait_for_kev
    exit 0
fi

# 2. Render LaunchAgent plist (fixed key order, XML-escaped, matching gateway-daemon.ts).
mkdir -p "${PLIST_DIR}" "${LOG_DIR}"

TMP_PLIST="${PLIST_PATH}.tmp"
BACKUP_PLIST="${PLIST_PATH}.bak"
HAD_EXISTING=0
if [ -f "${PLIST_PATH}" ]; then
    HAD_EXISTING=1
    cp "${PLIST_PATH}" "${BACKUP_PLIST}"
fi

cat > "${TMP_PLIST}" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$(xml_escape "${KEV_LABEL}")</string>
    <key>ProgramArguments</key>
    <array>
        <string>$(xml_escape "${UV_BIN}")</string>
        <string>run</string>
        <string>--extra</string>
        <string>serve</string>
        <string>--no-dev</string>
        <string>python</string>
        <string>-m</string>
        <string>kev.serve</string>
        <string>--run</string>
        <string>$(xml_escape "${KEV_RUN}")</string>
        <string>--fallback</string>
        <string>$(xml_escape "${KEV_RUN}")</string>
        <string>--host</string>
        <string>$(xml_escape "${KEV_HOST}")</string>
        <string>--port</string>
        <string>$(xml_escape "${KEV_PORT}")</string>
    </array>
    <key>WorkingDirectory</key>
    <string>$(xml_escape "${KEV_DIR}")</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>$(xml_escape "${PATH}")</string>
    </dict>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>ThrottleInterval</key>
    <integer>10</integer>
    <key>StandardOutPath</key>
    <string>$(xml_escape "${OUT_LOG}")</string>
    <key>StandardErrorPath</key>
    <string>$(xml_escape "${ERR_LOG}")</string>
</dict>
</plist>
EOF

UNCHANGED=0
if [ "${HAD_EXISTING}" = '1' ] && cmp -s "${TMP_PLIST}" "${PLIST_PATH}"; then
    UNCHANGED=1
    rm -f "${TMP_PLIST}"
else
    mv -f "${TMP_PLIST}" "${PLIST_PATH}"
fi

WAS_LOADED=0
if is_loaded; then
    WAS_LOADED=1
fi

if [ "${UNCHANGED}" = '1' ] && [ "${WAS_LOADED}" = '1' ]; then
    rm -f "${BACKUP_PLIST}"
    info "LaunchAgent unchanged and already loaded (${PLIST_PATH})"
else
    if [ "${WAS_LOADED}" = '1' ]; then
        info "reloading ${KEV_LABEL}"
        launchctl bootout "gui/${UID_NUM}/${KEV_LABEL}" >/dev/null 2>&1 || true
        wait_for_unload || true
    fi

    if ! launchctl bootstrap "gui/${UID_NUM}" "${PLIST_PATH}" 2>/dev/null; then
        if [ "${WAS_LOADED}" = '1' ]; then
            sleep 0.25
        fi
        if ! launchctl bootstrap "gui/${UID_NUM}" "${PLIST_PATH}"; then
            if [ "${HAD_EXISTING}" = '0' ]; then
                rm -f "${PLIST_PATH}"
                err "launchctl bootstrap failed (removed ${PLIST_PATH})"
            else
                mv -f "${BACKUP_PLIST}" "${PLIST_PATH}"
                launchctl bootstrap "gui/${UID_NUM}" "${PLIST_PATH}" >/dev/null 2>&1 || true
                err "launchctl bootstrap failed (restored previous ${PLIST_PATH})"
            fi
        fi
    fi
    rm -f "${BACKUP_PLIST}"
    info "LaunchAgent loaded: ${KEV_LABEL} (${PLIST_PATH})"
fi

rm -f "${BACKUP_PLIST}"

wait_for_kev
