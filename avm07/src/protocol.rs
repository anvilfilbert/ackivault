use crate::adapter::{signed_external, SHELL_CURRENCY_ID};
use crate::grant::Payment;
use crate::state::VaultError;
use avm_contract_sdk::{
    Caller, CanonicalMessage, CurrencyAmount, ExternalMessage, InternalMessage, MessageInput,
    OutboundIntent,
};

pub type AgentId = [u8; AGENT_BYTES];
// A v2 grant identifies the sending wallet by its complete address, never a claimed key.
pub const AGENT_BYTES: usize = 64;
pub const STATE_VERSION: u8 = 2;

pub fn valid_agent(agent: &AgentId, _owner: &[u8; 32]) -> bool {
    agent[..32] != [0; 32] && agent[32..] != [0; 32]
}

pub fn deployment(input: MessageInput<'_>) -> Result<([u8; 32], &[u8]), VaultError> {
    signed_external(input)?;
    let deploy = input.deploy().map_err(|_| VaultError::InvalidArguments)?;
    Ok((deploy.owner_id(), deploy.init_data()))
}

pub fn payment(input: MessageInput<'_>) -> Result<(AgentId, u64, &[u8]), VaultError> {
    let (Caller::Internal(source), CanonicalMessage::Internal(message)) =
        (input.caller, input.message)
    else {
        return Err(VaultError::InvalidCallerType);
    };
    if source != message.source
        || message.is_callback()
        || message.has_callback_request()
        || message.event_reads.is_some()
        || message.body.len() != 25
    {
        return Err(VaultError::InvalidArguments);
    }
    if !message.extra.is_empty() {
        return Err(VaultError::InvalidIncomingValue);
    }
    let mut wallet = [0; AGENT_BYTES];
    wallet[..32].copy_from_slice(&source.dapp_id);
    wallet[32..].copy_from_slice(&source.account_id);
    let nonce = u64::from_le_bytes(
        message.body[..8]
            .try_into()
            .map_err(|_| VaultError::InvalidArguments)?,
    );
    Ok((wallet, nonce, &message.body[8..]))
}

pub fn external_value(message: ExternalMessage<'_>) -> bool {
    !message.extra.is_empty()
}

pub fn deposit_shape(message: InternalMessage<'_>) -> bool {
    !message.is_deploy()
}

pub fn outbound(payment: Payment) -> OutboundIntent {
    OutboundIntent {
        input_index: 0,
        destination: payment.destination,
        fuel_fee_shells: payment.reserve_shells,
        extra: vec![CurrencyAmount {
            currency_id: SHELL_CURRENCY_ID,
            amount: payment.amount_shells,
        }],
        method_id: payment.method_id,
        body: Vec::new(),
    }
}
