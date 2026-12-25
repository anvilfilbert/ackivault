# AckiVault

[![Local AVM verification](https://github.com/anvilfilbert/ackivault/actions/workflows/stand-e2e.yml/badge.svg?branch=main)](https://github.com/anvilfilbert/ackivault/actions/workflows/stand-e2e.yml)
[![License: MIT-0](https://img.shields.io/badge/License-MIT--0-blue.svg)](LICENSE)

**How much can an agent spend before the vault says no?**

In the [local console](console/README.md), start with an allowance of 1,000 test units. Pay 10 and the vault counts 15 against the allowance because each payment includes a reserve of 5. Try 981 next. With only 985 left, the vault rejects the payment by one unit. Revoke the grant and even a payment of 1 will fail.

AckiVault is an experimental Rust contract for the [Acki Nacki AVM](https://github.com/gosh-sh/avm-sdk). The owner fixes the allowance, expiry and up to four recipients when the vault is created. The agent can spend only within those limits. The owner can revoke the grant permanently and recover funds after revocation or expiry.

**Phase 1 is complete. The hosted lab is offline.** You can run the test journey on Linux or inspect [saved receipts](console/README.md#evidence-viewer) on a Mac. The console uses test identities and local funds. There is no network deployment or independent security audit. Keep real keys and funds out of the lab.

## Phase 2 remains open

Could an IDE use several models a buyer already paid for without handing over a wallet key? The [research notes](docs/phase2-research.md) explain what DEX.DO already offers and which questions still need testing. AckiVault does not buy inference, route requests or hold customer credentials.

## Start reviewing

- [Verification guide](docs/verification.md): reproduce the journey and inspect its receipts.
- [Native CI runs](https://github.com/anvilfilbert/ackivault/actions/workflows/stand-e2e.yml): Rust checks, clean rebuild comparison, recipient delivery and journal replay.
- [Shared grant rules](shared/grant.rs), [key authorization](contract/src/protocol.rs), [wallet authorization](avm07/src/protocol.rs) and [behavior tests](contract/tests).
- [Design and trust boundaries](docs/superpowers/specs/2026-10-12-ackivault-design.md).

## Choose a test environment

| Target | Agent authority | How to verify |
| --- | --- | --- |
| [Phase 1 console and receipts](contract/) · SDK 0.2.0 | A separate external signing key, distinct from the owner | [Original stand and console](docs/verification.md#reproduce-the-evidence) |
| [Wallet experiment](avm07/) · SDK 0.7.7 | An internal request from one fixed wallet address | [Guest tests and Linux stand](docs/verification.md#wallet-experiment) |

Both builds compile the [shared Rust modules](shared/) against their own SDK. Keep the entire checkout when building either target. Each uses a different message format and state layout. The web console reads V1 receipts only.

## Verify the Phase 1 console contract

Use Linux x86-64-v3 with glibc 2.39 or later, Rustup and `jq`. Install the [pinned AVM SDK 0.2.0 / guest SDK 0.1.1 release](https://github.com/gosh-sh/avm-sdk/releases/tag/avm-dev-06e96ef71006-sdk-0748f4f0767a), and put its `bin/` directory on `PATH`. Do not mix the packaged stand with a different SDK revision. The Rust version is pinned in `rust-toolchain.toml`; Cargo pins the matching SDK source.

SDK 0.2.0 changes local state/event commitments and does not migrate old stand state. Create fresh local test state and rebuild/redeploy both contracts; keep old state with its matching old binary/profile for historical replay. Rebuilt code hashes and FUEL usage may differ. These local checks do not establish Shellnet or Mainnet compatibility or readiness for an authenticated VPS installation.

```sh
cargo fmt --manifest-path contract/Cargo.toml --check
cargo test --manifest-path contract/Cargo.toml --locked
cargo clippy --manifest-path contract/Cargo.toml --target wasm32-unknown-unknown --locked -- -D warnings
avm-contract-build build --manifest-path contract/Cargo.toml
avm-contract-build build --manifest-path tests/stand/receipt/Cargo.toml
```

Then run the local journey using the command in the [verification guide](docs/verification.md), or start the [console](console/README.md). The [CI workflow](.github/workflows/stand-e2e.yml) is the complete automated recipe, including the SDK archive checksum and both contract builds. Node.js 22 is needed only for the console and its tests.

A translated amd64 container on an ARM Mac does not establish native-stand compatibility. The Mac can run the read-only evidence viewer; actual guest execution is verified on native Linux CI.

## Important boundaries

A rejected call can still cost execution fees. The spending cap covers amounts and outbound reserves. The console checks the recipient’s state before reporting delivery. The AVM host verifies signatures. The [verification guide](docs/verification.md) explains what the tests can establish.

## License and security

AckiVault’s code and documentation are open source under [MIT No Attribution (MIT-0)](LICENSE). You can use, modify, redistribute and sell them, including in closed-source products. You don’t have to credit AckiVault or include its license notice. The AVM SDK and third-party dependencies keep their own licenses.

Report vulnerabilities through [private security reporting](SECURITY.md). Use GitHub issues for non-sensitive bugs and reproducibility questions.
