# Phase 2 research · open and untested

Phase 1 ends with the local vault. No integration, customer credentials, live purchases or network transactions were used to test Phase 2.

## What a buyer can try without a relay

The [DEX.DO buyer guide](https://markets.dex.do/buyer-integration.md) describes one inference endpoint for Responses and Chat Completions. An IDE can choose a model the buyer already has access to. This documented path lists no requirement to deploy an AckiVault contract or obtain a new DApp ID. The gateway can send a refused request to another seller, so choosing a model does not guarantee a specific seller.

The [inference key guide](https://docs.ackinacki.com/markets.dex.do/documentation/how-to-buy-ai-inference-on-dex.do.md) describes a default key covering current and future models. Buyers can create a separate key for selected models and edit its permissions. The dashboard shows account usage for accessible models. Those totals alone cannot settle the cost of an interrupted request or establish a hard limit for one key.

If work resumes, first test a selected-model key on the buyer’s device using already purchased capacity. Check what the key can authorize, how quickly revocation works and whether the buyer can reconcile a dropped stream. Keep purchasing and signing outside that experiment. A single IDE address may already meet the buyer’s needs.

## What changes with DEX.DO 2.0

The [December 25 bulletin](https://github.com/gosh-sh/docs.ackinacki.com/blob/1b22e20d29d6a81a319b10934cfc2baf984b5e03/acki-nacki-news.md) ends support for the v1 CLI. It describes v2 on Shellnet and a future Mainnet launch with AVM. The dashboard key above and the [v2 local chat adapter](https://github.com/gosh-sh/dex-do-2.0/blob/57ce4209fc8c35c77f05692fdd5bf71f6dd50f73/clients/README.md) have different spending powers.

The adapter ignores the IDE’s API key. Its buyer software uses a funded wallet, can switch sellers and automatically tops up deals up to the wallet balance. Keep it on the buyer’s machine. Exposing that local port as a shared service would give callers access to the buyer’s spending power.

The [buyer SDK](https://github.com/gosh-sh/dex-do-2.0/blob/57ce4209fc8c35c77f05692fdd5bf71f6dd50f73/crates/tee-buyer/README.md) offers a narrower experiment. Choosing a specific offer and funding it manually disables automatic seller changes and top-ups for that deal. Network fees remain separate. This leaves the wallet key with its full authority. [Seller hardware attestation](https://github.com/gosh-sh/dex-do-2.0/blob/57ce4209fc8c35c77f05692fdd5bf71f6dd50f73/specs/TEE_Miner_Specification.md) checks the miner image and keys. It cannot enforce an AckiVault allowance on the buyer’s wallet.

## What a future version would need

The concept is one API address for an IDE or agent, routing each request to a
selected model through separately purchased DEX.DO access. DEX.DO would remain
the marketplace, matching and settlement system, not be replaced by another
exchange or by the experimental AckiVault contract.

The intended first scope is buyer-only. Each purchase or refill would need
explicit customer approval of model, capacity, price ceiling, fees and total
exposure, including locked funds. Inference within already purchased capacity
would not require another purchase approval. There would be no silent refill,
model substitution, answer splicing or reuse of an expected refund as spendable
funds. A customer-run helper is not an assumed requirement.

The essential security constraint is **no unrestricted customer trading keys on
the hosted service**. An approval button, encryption at rest or keeping the main
wallet key elsewhere does not by itself restrict a hosted trading-note key.

## Historical source review · 16 October 2026

These findings concern the older purchase and handover path. They do not describe the current dashboard key. The review examined official CLI v0.8.0 at
[`2053ece9323a408f38f8a163b11653b44a6d72c1`](https://github.com/gosh-sh/dexdo-cli/tree/2053ece9323a408f38f8a163b11653b44a6d72c1)
and backend development source at
[`7cef8cfa00666d8650b2fe4ed38ba55e68f28b72`](https://github.com/gosh-sh/dexdo/tree/7cef8cfa00666d8650b2fe4ed38ba55e68f28b72).
These are different source snapshots, not a verified live compatibility pair.

| Question | Observation in the inspected source |
| --- | --- |
| Is inference authenticated with a separate limited key? | The buyer uses its `Note` to decrypt the seller handover and sign a gateway challenge. The seller verifies that signature against the matched buyer identity. No separate inference-only delegation was established in these paths. |
| Is keeping the master wallet key outside the server sufficient? | No. The inspected PrivateNote owner key also authorizes buying, ownership changes, lifecycle operations and withdrawal. Withdrawal has exit gates but accepts a supplied destination; this is broader than inference-only access. |
| Do REST API scopes solve it? | The inspected backend supports `USER_DATA` and `TRADE` for account/prediction routes. Registration submits the PN secret to that backend. This is not evidence of restricted inference delegation or a requirement for the CLI's direct gateway path. |
| Can a saved deal simply be exported as limited access? | The inspected `export --deal` is a secret-free audit export, not a demonstrated inference-access delegation package. |

Primary evidence:

- [Buyer identity and handover decryption](https://github.com/gosh-sh/dexdo-cli/blob/2053ece9323a408f38f8a163b11653b44a6d72c1/crates/dexdo/src/buyer/mod.rs#L41-L115),
  [gateway challenge signing](https://github.com/gosh-sh/dexdo-cli/blob/2053ece9323a408f38f8a163b11653b44a6d72c1/crates/dexdo/src/buyer/mod.rs#L490-L513)
  and [seller verification](https://github.com/gosh-sh/dexdo-cli/blob/2053ece9323a408f38f8a163b11653b44a6d72c1/crates/dexdo/src/seller/auth.rs#L96-L138).
- PrivateNote [ownership](https://github.com/gosh-sh/dexdo/blob/7cef8cfa00666d8650b2fe4ed38ba55e68f28b72/contracts/dex/PrivateNote.sol#L499-L518),
  [purchase authorization](https://github.com/gosh-sh/dexdo/blob/7cef8cfa00666d8650b2fe4ed38ba55e68f28b72/contracts/dex/PrivateNote.sol#L878-L896),
  [buyer lifecycle](https://github.com/gosh-sh/dexdo/blob/7cef8cfa00666d8650b2fe4ed38ba55e68f28b72/contracts/dex/PrivateNote.sol#L1034-L1114)
  and [withdrawal](https://github.com/gosh-sh/dexdo/blob/7cef8cfa00666d8650b2fe4ed38ba55e68f28b72/contracts/dex/PrivateNote.sol#L2641-L2683).
- [REST authentication and account model](https://github.com/gosh-sh/dexdo/blob/7cef8cfa00666d8650b2fe4ed38ba55e68f28b72/docs/tech-specs/auth.md#L60-L96),
  [registered permissions](https://github.com/gosh-sh/dexdo/blob/7cef8cfa00666d8650b2fe4ed38ba55e68f28b72/crates/infrastructure/src/account_registry.rs#L42-L45)
  and [secret storage](https://github.com/gosh-sh/dexdo/blob/7cef8cfa00666d8650b2fe4ed38ba55e68f28b72/crates/infrastructure/src/account_registry.rs#L110-L154).
- [Audit export interface](https://github.com/gosh-sh/dexdo-cli/blob/2053ece9323a408f38f8a163b11653b44a6d72c1/crates/dexdo/src/cli/args.rs#L1381-L1393).

These are trust-boundary observations, not a claim of an upstream vulnerability.
The search was not exhaustive: absence of a supported external signer or limited
key in the inspected paths does not prove that every possible integration is
impossible. The [Note abstraction](https://github.com/gosh-sh/dexdo-cli/blob/2053ece9323a408f38f8a163b11653b44a6d72c1/crates/core/src/note.rs#L46-L59)
alone is not a working remote signer or an enforceable spending policy.

## DApp ID and deployment are separate questions

A hosted API using existing DEX.DO contracts does not automatically need its own
on-chain contract system. The inspected [DEX routing helper](https://github.com/gosh-sh/dexdo/blob/7cef8cfa00666d8650b2fe4ed38ba55e68f28b72/crates/chain/src/dapp.rs#L6-L30)
uses existing protocol routing. A DApp ID alone does not restrict key authority.

For a new TVM contract system, the [official deployment guide](https://dev.ackinacki.com/)
describes an externally deployed root whose DApp ID equals its account ID;
internally deployed children normally inherit the sending DApp. Compatible
tooling, signed deployment material and execution funding are required.
`DappConfig` is the separate shared execution-credit mechanism. Tutorial funding
amounts are not an AckiVault cost estimate.

The reviewed [Rust AVM SDK distribution](https://github.com/gosh-sh/avm-sdk/blob/36d1157f22504b39f77587f3ea325d36216f4ec3/README.md)
describes local-stand development. This review did not verify a supported public
Mainnet deployment route for the Phase 1 Rust contract. Also, [Bee Engine/AN
Wallet authorization](https://dev.ackinacki.com/bee-engine/bee-engine-sdk-integration-documentation)
must not be confused with general arbitrary-contract signing.

## What remains unproven

Before any future implementation or customer pilot, establish:

1. An enforceable authority boundary outside the hosted relay: a supported
   restricted credential, constrained signing interface or another explicitly
   reviewed design. Merely moving an unrestricted signer to another server is
   insufficient.
2. Separate authorization for funding, purchases, inference, usage accounting,
   disputes, close/recovery and withdrawals. Seller claims and refunds are not
   interchangeable with buyer signing authority.
3. Exact upstream/network compatibility and a real end-to-end journey, including
   rejection of unapproved purchases, exhausted capacity, interrupted delivery,
   revocation, settlement and owner recovery. No such Phase 2 journey was run.
4. Per-customer/model isolation and accurate distinction between usable capacity,
   spendable funds, locks, charges and pending refunds. Stopping HTTP requests
   must not be presented as cancelling or settling a deal.
5. Privacy and security verification. A conventional relay can see prompts and
   answers in transit; TLS on both legs does not hide them from the relay.
   Content retention/logging should be off by default. Independent review is
   needed before any wider customer launch.

**Open decision.** A hosted relay would need a clear benefit over direct access and evidence that it cannot exercise unrestricted trading authority. The question remains open.
