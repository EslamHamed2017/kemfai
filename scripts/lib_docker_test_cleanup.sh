#!/usr/bin/env bash
# Shared fail-closed cleanup for disposable, label-owned Docker test containers.
# Call kemfai_docker_cleanup_init once, register each intended name BEFORE create/run,
# and invoke kemfai_cleanup_owned_containers from the caller's EXIT trap.

kemfai_docker_cleanup_init() {
  KEMFAI_CLEANUP_LABEL_KEY="$1"
  KEMFAI_CLEANUP_RUN_ID="$2"
  KEMFAI_CLEANUP_LABEL="${1}=${2}"
  KEMFAI_CLEANUP_CONTAINER_INTENTS=()
  KEMFAI_CLEANUP_NETWORK_INTENTS=()
}

kemfai_register_network_intent() {
  [ "$#" -eq 1 ] && [ -n "$1" ] || {
    echo "FAIL cleanup: refusing an empty network intent" >&2
    return 1
  }
  KEMFAI_CLEANUP_NETWORK_INTENTS+=("$1")
}

kemfai_register_container_intent() {
  [ "$#" -eq 1 ] && [ -n "$1" ] || {
    echo "FAIL cleanup: refusing an empty container intent" >&2
    return 1
  }
  KEMFAI_CLEANUP_CONTAINER_INTENTS+=("$1")
}

kemfai_exact_owned_network_id() {
  local name="$1" resource_id inspected
  if ! resource_id="$(docker network ls -q --no-trunc --filter "name=^${name}$")"; then
    return 3
  fi
  [ -n "$resource_id" ] || return 1
  case "$resource_id" in *$'\n'*) return 3 ;; esac
  if ! inspected="$(docker network inspect -f "{{.Id}} {{ index .Labels \"${KEMFAI_CLEANUP_LABEL_KEY}\" }}" "$resource_id")"; then
    return 3
  fi
  [ "$inspected" = "${resource_id} ${KEMFAI_CLEANUP_RUN_ID}" ] || return 2
  printf '%s\n' "$resource_id"
}

kemfai_exact_owned_container_id() {
  local name="$1" resource_id inspected
  if ! resource_id="$(docker ps -aq --no-trunc --filter "name=^/${name}$")"; then
    return 3
  fi
  [ -n "$resource_id" ] || return 1
  case "$resource_id" in *$'\n'*) return 3 ;; esac
  if ! inspected="$(docker inspect -f "{{.Id}} {{ index .Config.Labels \"${KEMFAI_CLEANUP_LABEL_KEY}\" }}" "$resource_id")"; then
    return 3
  fi
  [ "$inspected" = "${resource_id} ${KEMFAI_CLEANUP_RUN_ID}" ] || return 2
  printf '%s\n' "$resource_id"
}

kemfai_cleanup_owned_networks() {
  local failed=0 index name resource_id ownership_status survivors
  for ((index=${#KEMFAI_CLEANUP_NETWORK_INTENTS[@]}-1; index>=0; index--)); do
    name="${KEMFAI_CLEANUP_NETWORK_INTENTS[$index]}"
    resource_id="$(kemfai_exact_owned_network_id "$name")"
    ownership_status=$?
    case "$ownership_status" in
      0)
        if ! docker network rm "$resource_id" >/dev/null; then
          echo "FAIL cleanup: could not remove verified network '$name'" >&2
          failed=1
        fi
        ;;
      1) ;;
      2)
        echo "FAIL cleanup: tracked network '$name' has a nonmatching identity/label; not touching it" >&2
        failed=1
        ;;
      *)
        echo "FAIL cleanup: unable to establish ownership of tracked network '$name'; not touching it" >&2
        failed=1
        ;;
    esac
  done
  if ! survivors="$(docker network ls -q --no-trunc --filter "label=${KEMFAI_CLEANUP_LABEL}")"; then
    echo "FAIL cleanup: unable to verify exact-label network cleanup for ${KEMFAI_CLEANUP_LABEL}" >&2
    failed=1
  elif [ -n "$survivors" ]; then
    echo "FAIL cleanup: exact-label network survivor(s) remain for ${KEMFAI_CLEANUP_LABEL}" >&2
    failed=1
  fi
  return "$failed"
}

kemfai_cleanup_owned_resources() {
  local initial_status="$1" cleanup_failed=0
  kemfai_cleanup_owned_containers || cleanup_failed=1
  kemfai_cleanup_owned_networks || cleanup_failed=1
  if [ "$initial_status" -ne 0 ]; then
    return "$initial_status"
  fi
  return "$cleanup_failed"
}

kemfai_cleanup_owned_containers() {
  local failed=0 index name resource_id ownership_status survivors
  for ((index=${#KEMFAI_CLEANUP_CONTAINER_INTENTS[@]}-1; index>=0; index--)); do
    name="${KEMFAI_CLEANUP_CONTAINER_INTENTS[$index]}"
    resource_id="$(kemfai_exact_owned_container_id "$name")"
    ownership_status=$?
    case "$ownership_status" in
      0)
        # -v removes anonymous volumes attached to this container. Docker retains
        # named volumes, and this helper never invokes a volume/prune operation.
        if ! docker rm -f -v "$resource_id" >/dev/null; then
          echo "FAIL cleanup: could not remove verified container '$name' with anonymous volumes" >&2
          failed=1
        fi
        ;;
      1) ;; # Intent was registered, but create/run never produced a surviving container.
      2)
        echo "FAIL cleanup: tracked container '$name' has a nonmatching identity/label; not touching it" >&2
        failed=1
        ;;
      *)
        echo "FAIL cleanup: unable to establish ownership of tracked container '$name'; not touching it" >&2
        failed=1
        ;;
    esac
  done
  if ! survivors="$(docker ps -aq --no-trunc --filter "label=${KEMFAI_CLEANUP_LABEL}")"; then
    echo "FAIL cleanup: unable to verify exact-label container cleanup for ${KEMFAI_CLEANUP_LABEL}" >&2
    failed=1
  elif [ -n "$survivors" ]; then
    echo "FAIL cleanup: exact-label container survivor(s) remain for ${KEMFAI_CLEANUP_LABEL}" >&2
    failed=1
  fi
  return "$failed"
}

kemfai_install_cleanup_signal_traps() {
  trap 'exit 130' INT
  trap 'exit 143' TERM
}
