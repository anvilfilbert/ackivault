#!/usr/bin/env bash
# AVM 0.7.7 only. Separate addresses, fresh local state and test-only artifacts.
set -Eeuo pipefail
shopt -s inherit_errexit
trap 'echo "Wallet stand check failed at line $LINENO. Inspect the local receipts." >&2' ERR
sdk="${1:?SDK release directory required}"
wallet="${2:?SDK source directory required}/examples/wallet"
work="${3:?new output directory required}"
mkdir -p "$(dirname "$work")"
mkdir "$work"
jq -e '.sdk_commit == "da280e8cb8c6ddebbba7b74f8bd3910403a9a6fc" and .bundle_version == "0.7.7"' "$sdk/BUILD-MANIFEST.json" >/dev/null
"$sdk/bin/avm-contract-build" build --manifest-path "$wallet/Cargo.toml"
"$sdk/bin/avm-contract-build" build --manifest-path avm07/receipt/Cargo.toml --for-testing
"$sdk/bin/avm-contract-build" build --manifest-path avm07/Cargo.toml --for-testing

run() {
  "$sdk/bin/avm-local-stand" "$1" --state "$work/stand.state" \
    --wasmtime-profile "$sdk/profiles/wasmtime-release-profile.v1" "${@:2}"
}

le() {
  printf "%0$(($2 * 2))x" "$1" | fold -w2 | tac | tr -d '\n'
}

deploy() {
  local salt="$1" owner="$2" args="$3" addr
  shift 3
  local options=(deploy "$@" --salt-hex "$salt" --owner-id "$owner" --init-json "$args"
    --block-time 1800000000 --created-at 1800000000 --expire-at 1800003600 --fuel-fee-shells 100000)
  addr="$(run "${options[@]}" --quote-address | jq -er '.address | select(test("^[0-9a-f]{64}:[0-9a-f]{64}$"))')"
  run fund-user --address "$addr" --shells 10000000 > "$work/fund-$salt.json"
  run "${options[@]}" > "$work/deploy-$salt.json"
  jq -e '.status == "ok"' "$work/deploy-$salt.json" >/dev/null
  printf '%s' "$addr"
}

call() {
  local time="$1" addr="$2" identity="$3" method="$4" args="$5"
  run call --address "$addr" --method "$method" --args-json "$args" --identity "$identity" \
    --extra-currencies '' --block-time "$time" --created-at "$time" --expire-at "$((time+3600))" \
    --fuel-fee-shells 100000 > "$work/$time.json"
  jq -e '.status == "ok" and .raw_executor_output[8:16] == "00000000"' "$work/$time.json" >/dev/null
}

pay() {
  local body
  # wallet.send wraps a raw internal message with no callback and no attached currency.
  body="${vault/:/}$(le 0xa63b276369fcbcee 8)$(le 100000 16)0000$(le "$2" 8)00$(le "$3" 16)"
  call "$1" "$agent" user wallet.send "\"0x$body\""
}

vault_state() { run inspect --account "$vault" | jq -er '.raw_state | select(length == 1010)'; }
expect_delivery() {
  local observed
  observed="$(run inspect --account "$recipient" | jq -er '.raw_state')"
  if [[ "$observed" != "$(le "$1" 16)$(le "$2" 8)" ]]; then
    echo "Expected $1 SHELL in $2 deliveries. Observed recipient state $observed" >&2
    exit 1
  fi
}

run init --dapp-id "$(printf '22%.0s' {1..32})" > "$work/init.json"
owner="$(jq -er .identities.developer "$work/init.json")"
user="$(jq -er .identities.user "$work/init.json")"
[[ "$owner" != "$user" ]]
agent="$(deploy 01 "$user" null --wasm "$wallet/target/avm/contract.wasm" \
  --acab "$wallet/target/avm/contract.acab" --descriptor "$wallet/target/avm/contract.descriptor")"
recipient="$(deploy 02 "$owner" null --wasm avm07/receipt/target/avm/contract.wasm \
  --acab avm07/receipt/target/avm/contract.acab --descriptor avm07/receipt/target/avm/contract.descriptor)"
destination="${recipient/:/}$(le 0xe940cf114abdd07a 8)$(le 1000 16)"
init="${agent/:/}$(le 1800003600 4)$(le 3000 16)01$destination$(printf '%0528d' 0)"
vault="$(deploy 03 "$owner" "\"0x$init\"" --wasm avm07/target/avm/contract.wasm \
  --acab avm07/target/avm/contract.acab --descriptor avm07/target/avm/contract.descriptor)"
initial="$(vault_state)"
[[ "${initial:0:194}" == "02$owner${agent/:/}" ]]
expect_delivery 0 0
if run call --address "$vault" --identity user --method ackivault.revoke --args-json null \
  --extra-currencies '' --block-time 1800000005 --created-at 1800000005 --expire-at 1800003600 \
  --fuel-fee-shells 100000 > "$work/foreign.json"; then
  echo "Unexpected external admission of the agent" >&2
  exit 1
fi
jq -e '.error | contains("AccountKeyNotAllowed")' "$work/foreign.json" >/dev/null
[[ "$(vault_state)" == "$initial" ]]
pay 1800000010 1 10
paid="$(vault_state)"
[[ "${paid:234:32}" == "$(le 1010 16)" ]] || { echo "Expected 1010 spent, observed little-endian ${paid:234:32}" >&2; exit 1; }
expect_delivery 10 1
pay 1800000020 1 10
[[ "$(vault_state)" == "$paid" ]]
pay 1800000030 2 991
[[ "$(vault_state)" == "$paid" ]]
expect_delivery 10 1
call 1800000040 "$vault" developer ackivault.revoke null
revoked="$(vault_state)"
[[ "${revoked:266:2}" == 01 ]]
pay 1800000050 2 1
[[ "$(vault_state)" == "$revoked" ]]
call 1800000060 "$vault" developer ackivault.withdraw "\"0x$destination$(le 7 16)\""
expect_delivery 17 2
run inspect > "$work/final.json"
run replay > "$work/replay.json"
jq -e --slurpfile final "$work/final.json" '.status == "ok" and
  .account_state_root == $final[0].account_state_root and
  .accepted_input_count == $final[0].accepted_input_count and
  .cumulative_fee_shells == $final[0].cumulative_fee_shells' "$work/replay.json" >/dev/null
