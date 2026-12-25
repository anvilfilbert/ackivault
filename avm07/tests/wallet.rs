//! Guest boundary fixtures. The native stand separately checks host authorization.
use ackivault_wallet::{
    abi::{PAY_METHOD_ID, REVOKE_METHOD_ID, WITHDRAW_METHOD_ID},
    state::{decode_state, VaultError},
    AckiVault,
};
use avm_contract_sdk::{decode_message_input, Contract, MessageOutput, StateUpdate};

const OWNER: [u8; 32] = [1; 32];
const WALLET: [u8; 64] = {
    let mut address = [2; 64];
    address[32] = 7;
    address
};
const VAULT: [u8; 64] = [9; 64];

fn envelope(time: u32, state: &[u8], source: &[u8; 64], key: &[u8; 32], message: &[u8]) -> Vec<u8> {
    let mut input = b"ACMI".to_vec();
    input.extend([0; 8]);
    input.extend(time.to_le_bytes());
    input.extend([0; 36]);
    input.push(message[0]);
    input.extend([0; 7]);
    input.extend(source);
    input.extend(key);
    input.extend(VAULT);
    input.extend([0; 40]);
    input.extend(1_u16.to_le_bytes());
    input.extend(2_u32.to_le_bytes());
    input.extend(100000_u128.to_le_bytes());
    for field in [state, message, &[]] {
        input.extend(u32::try_from(field.len()).unwrap().to_le_bytes());
        input.extend(field);
    }
    input
}

fn external(key: [u8; 32], nonce: u64, method: u64, body: &[u8], state: &[u8]) -> Vec<u8> {
    let mut msg = vec![0; 192];
    msg[0] = 1;
    msg[1] = if method == 0 { 3 } else { 1 };
    msg[4..8].copy_from_slice(&u32::try_from(body.len()).unwrap().to_le_bytes());
    msg[8..16].copy_from_slice(&method.to_le_bytes());
    msg[32..40].copy_from_slice(&nonce.to_le_bytes());
    msg[48..112].copy_from_slice(&VAULT);
    msg[112..144].copy_from_slice(&key);
    msg[144] = 64;
    msg.extend(body);
    msg.extend([0xaa; 64]);
    envelope(10, state, &[0; 64], &key, &msg)
}

fn process(bytes: &[u8]) -> MessageOutput {
    AckiVault::process_message(decode_message_input(bytes).unwrap())
}

fn accepted(output: MessageOutput) -> Vec<u8> {
    assert_eq!(output.status_code, 0);
    let Some(StateUpdate::FullReplace(bytes)) = output.state_update else {
        panic!("expected vault state")
    };
    bytes
}

fn rejected(output: MessageOutput, expected: VaultError) {
    assert_eq!(output.status_code, expected.status_code());
    assert!(output.state_update.is_none());
    assert!(output.outbound_intents.is_empty());
    assert!(output.event_intents.is_empty());
    assert!(output.callback_intents.is_empty());
}

fn deploy(wallet: [u8; 64]) -> MessageOutput {
    let mut body = vec![0; 288];
    body[..4].copy_from_slice(b"ACDP");
    body[136..168].copy_from_slice(&OWNER);
    body[268..272].copy_from_slice(&437_u32.to_le_bytes());
    body.extend(wallet);
    body.extend(100_u32.to_le_bytes());
    body.extend(100_u128.to_le_bytes());
    body.push(1);
    body.extend([3; 64]);
    body.extend(7_u64.to_le_bytes());
    body.extend(5_u128.to_le_bytes());
    body.extend([0; 264]);
    let frame = external([4; 32], 0, 0, &body, &[]);
    AckiVault::init(decode_message_input(&frame).unwrap())
}

fn pay(state: &[u8], source: [u8; 64], nonce: u64, amount: u128, time: u32) -> MessageOutput {
    let mut msg = vec![0; 176];
    msg[4] = 25;
    msg[8..16].copy_from_slice(&PAY_METHOD_ID.to_le_bytes());
    msg[48..112].copy_from_slice(&source);
    msg[112..176].copy_from_slice(&VAULT);
    msg.extend(nonce.to_le_bytes());
    msg.push(0);
    msg.extend(amount.to_le_bytes());
    process(&envelope(time, state, &source, &[0; 32], &msg))
}

#[test]
fn separate_deployer_owner_and_wallet() {
    let state = accepted(deploy(WALLET));
    assert_eq!(state.len(), 505);
    assert_eq!(state[0], 2);
    assert_eq!(state[1..33], OWNER);
    let decoded = decode_state(&state).unwrap();
    assert_eq!(decoded.agent.dapp_id, WALLET[..32]);
    assert_eq!(decoded.agent.account_id, WALLET[32..]);
    assert_eq!(
        ackivault_wallet::state::encode_state(&decoded).unwrap(),
        state
    );
    assert_eq!(decode_state(&[1; 473]), Err(VaultError::InvalidStateLength));
    rejected(deploy([0; 64]), VaultError::InvalidAgentKey);
    rejected(
        process(&external(OWNER, 1, PAY_METHOD_ID, &[0; 25], &state)),
        VaultError::InvalidCallerType,
    );
    rejected(
        process(&external([4; 32], 1, REVOKE_METHOD_ID, &[], &state)),
        VaultError::UnauthorizedOwner,
    );
    for i in [0, 32] {
        let mut other = WALLET;
        other[i] = 8;
        rejected(pay(&state, other, 1, 10, 10), VaultError::UnauthorizedAgent);
    }
}

#[test]
fn wallet_spend_and_recovery() {
    let state = accepted(deploy(WALLET));
    let output = pay(&state, WALLET, 1, 10, 10);
    assert_eq!(output.outbound_intents.len(), 1);
    let transfer = &output.outbound_intents[0];
    assert_eq!(transfer.extra[0].amount, 10);
    assert_eq!(transfer.extra[0].currency_id, 2);
    assert_eq!(transfer.fuel_fee_shells, 5);
    let paid = accepted(output);
    assert_eq!(decode_state(&paid).unwrap().spent, 15);
    rejected(pay(&paid, WALLET, 1, 1, 11), VaultError::InvalidAgentNonce);
    rejected(pay(&paid, WALLET, 2, 81, 11), VaultError::CapExceeded);
    rejected(pay(&paid, WALLET, 2, 1, 100), VaultError::GrantExpired);
    let exact = accepted(pay(&paid, WALLET, 2, 80, 11));
    assert_eq!(decode_state(&exact).unwrap().spent, 100);
    let revoked = accepted(process(&external(OWNER, 1, REVOKE_METHOD_ID, &[], &paid)));
    rejected(pay(&revoked, WALLET, 2, 1, 12), VaultError::GrantRevoked);
    let mut recovery = vec![3; 64];
    recovery.extend(7_u64.to_le_bytes());
    recovery.extend(5_u128.to_le_bytes());
    recovery.extend(7_u128.to_le_bytes());
    let result = process(&external(OWNER, 2, WITHDRAW_METHOD_ID, &recovery, &revoked));
    assert_eq!(result.outbound_intents[0].extra[0].amount, 7);
    assert!(decode_state(&accepted(result)).unwrap().revoked);
}
