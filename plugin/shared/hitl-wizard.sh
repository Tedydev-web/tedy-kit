#!/usr/bin/env bash
# shellcheck shell=bash
set -euo pipefail
umask 077

WIZARD_NAME="${WIZARD_NAME:-hitl-wizard}"
WIZARD_STATE_FILE="${WIZARD_STATE_FILE:-${HOME}/.local/state/tedy/${WIZARD_NAME}.state}"
WIZARD_DRY_RUN=0
WIZARD_RESET=0

usage() {
  printf 'usage: %s [--state <file>] [--dry-run] [--reset] [--help]\n' "${WIZARD_NAME}"
}

parse_wizard_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --state)
        shift
        [[ $# -gt 0 ]] || { printf 'error: --state requires a path\n' >&2; exit 2; }
        WIZARD_STATE_FILE="$1"
        ;;
      --state=*)
        WIZARD_STATE_FILE="${1#--state=}"
        ;;
      --dry-run)
        WIZARD_DRY_RUN=1
        ;;
      --reset)
        WIZARD_RESET=1
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      *)
        printf 'error: unknown option %s\n' "$1" >&2
        usage >&2
        exit 2
        ;;
    esac
    shift
  done
}

stat_mode_octal() {
  if stat -c '%a' -- "$1" >/dev/null 2>&1; then
    stat -c '%a' -- "$1"
  else
    stat -f '%Lp' -- "$1"
  fi
}

normalize_state_path() {
  if [[ -z "${WIZARD_STATE_FILE}" || "${WIZARD_STATE_FILE}" == "-" ]]; then
    printf 'refused: invalid state file path\n' >&2
    exit 3
  fi
  if [[ "${WIZARD_STATE_FILE}" == -* ]]; then
    WIZARD_STATE_FILE="./${WIZARD_STATE_FILE}"
  fi
}

ensure_state_file() {
  normalize_state_path
  local dir
  dir="$(dirname -- "${WIZARD_STATE_FILE}")"
  if [[ -L "${dir}" ]]; then
    printf 'refused: state directory %s must not be a symlink\n' "${dir}" >&2
    exit 3
  fi
  if [[ ! -d "${dir}" ]]; then
    mkdir -p -m 700 -- "${dir}"
  fi
  if [[ -L "${WIZARD_STATE_FILE}" ]]; then
    printf 'refused: state file %s must not be a symlink\n' "${WIZARD_STATE_FILE}" >&2
    exit 3
  fi
  if [[ -e "${WIZARD_STATE_FILE}" ]]; then
    if [[ ! -f "${WIZARD_STATE_FILE}" ]]; then
      printf 'refused: state file %s must be a regular file\n' "${WIZARD_STATE_FILE}" >&2
      exit 3
    fi
    local mode
    mode="$(stat_mode_octal "${WIZARD_STATE_FILE}")"
    if [[ "${mode}" != "600" ]]; then
      printf 'refused: state file %s has mode %s (must be 600)\n' "${WIZARD_STATE_FILE}" "${mode}" >&2
      exit 3
    fi
    if [[ "${WIZARD_RESET}" -eq 1 ]]; then
      if [[ "${WIZARD_DRY_RUN}" -eq 1 ]]; then
        printf '[dry-run] would reset state file %s\n' "${WIZARD_STATE_FILE}"
        return 0
      fi
      rm -f -- "${WIZARD_STATE_FILE}"
    fi
  fi
  if [[ ! -e "${WIZARD_STATE_FILE}" ]]; then
    : > "${WIZARD_STATE_FILE}"
    chmod 600 -- "${WIZARD_STATE_FILE}"
  fi
  local final_mode
  final_mode="$(stat_mode_octal "${WIZARD_STATE_FILE}")"
  if [[ "${final_mode}" != "600" ]]; then
    printf 'refused: state file %s has mode %s (must be 600)\n' "${WIZARD_STATE_FILE}" "${final_mode}" >&2
    exit 3
  fi
}

validate_step_id() {
  local sid="$1"
  if [[ ! "${sid}" =~ ^[A-Za-z0-9._:-]+$ ]]; then
    printf 'refused: invalid step_id "%s"\n' "${sid}" >&2
    exit 2
  fi
}

step_done() {
  local step_id="$1"
  validate_step_id "${step_id}"
  grep -Fqx -- "${step_id}" "${WIZARD_STATE_FILE}"
}

mark_done() {
  local step_id="$1"
  validate_step_id "${step_id}"
  if ! step_done "${step_id}"; then
    printf '%s\n' "${step_id}" >> "${WIZARD_STATE_FILE}"
    chmod 600 -- "${WIZARD_STATE_FILE}"
  fi
}

confirm_step() {
  local title="$1"
  local blast_radius="$2"
  printf '\n[HITL] %s\n  blast radius: %s\n' "${title}" "${blast_radius}"
  if [[ "${WIZARD_DRY_RUN}" -eq 1 ]]; then
    printf '  [dry-run] skipped confirmation\n'
    return 0
  fi
  local reply=""
  printf '  type yes to execute (anything else aborts): '
  IFS= read -r reply || return 1
  [[ "${reply}" == "yes" ]]
}

prompt_secret() {
  local __tedy_var_name="$1"
  local __tedy_label="$2"
  if [[ ! "${__tedy_var_name}" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
    printf 'refused: invalid secret variable name "%s"\n' "${__tedy_var_name}" >&2
    exit 2
  fi
  local __tedy_secret_val=""
  printf '%s: ' "${__tedy_label}" >&2
  IFS= read -rs __tedy_secret_val
  printf '\n' >&2
  printf -v "${__tedy_var_name}" '%s' "${__tedy_secret_val}"
}

run_step() {
  [[ $# -ge 4 ]] || { printf 'error: run_step requires <step_id> <title> <blast_radius> <command...>\n' >&2; exit 2; }
  local step_id="$1"
  local title="$2"
  local blast_radius="$3"
  shift 3
  validate_step_id "${step_id}"
  if step_done "${step_id}"; then
    printf '[skip] %s (%s already completed)\n' "${step_id}" "${title}"
    return 0
  fi
  if ! confirm_step "${title}" "${blast_radius}"; then
    printf '[aborted] %s; state preserved at %s for resume\n' "${step_id}" "${WIZARD_STATE_FILE}" >&2
    exit 4
  fi
  if [[ "${WIZARD_DRY_RUN}" -eq 1 ]]; then
    printf '[dry-run] would run step %s: %s\n' "${step_id}" "${title}"
    return 0
  fi
  "$@"
  mark_done "${step_id}"
  printf '[done] %s\n' "${step_id}"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  parse_wizard_args "$@"
  ensure_state_file
  printf '%s ready (state=%s mode=600 dry_run=%s)\n' "${WIZARD_NAME}" "${WIZARD_STATE_FILE}" "${WIZARD_DRY_RUN}"
fi
