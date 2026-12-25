use crate::adapter::{signed_external, SHELL_CURRENCY_ID};
use crate::grant::Payment;
use crate::state::VaultError;
use avm_contract_sdk::{
    CurrencyAmount, ExternalMessage, InternalMessage, MessageInput, OutboundIntent,
};

pub type AgentId = [u8; AGENT_BYTES];
pub const AGENT_BYTES: usize = 32;
pub const STATE_VERSION: u8 = 1;

pub fn decode_agent(bytes: &[u8]) -> Option<AgentId> {
    bytes.try_into().ok()
}

pub fn encode_agent(agent: AgentId) -> [u8; AGENT_BYTES] {
    agent
}

pub fn valid_agent(agent: &AgentId, owner: &[u8; 32]) -> bool {
    *agent != [0; 32] && agent != owner
}

pub fn deployment(input: MessageInput<'_>) -> Result<([u8; 32], &[u8]), VaultError> {
    let message = signed_external(input)?;
    Ok((
        message.pubkey,
        crate::initialization::deployment_args(message.body)?,
    ))
}

pub fn payment(input: MessageInput<'_>) -> Result<(AgentId, u64, &[u8]), VaultError> {
    let message = signed_external(input)?;
    Ok((message.pubkey, message.nonce, message.body))
}

pub fn external_value(message: ExternalMessage<'_>) -> bool {
    message.value_main != 0 || !message.extra.is_empty()
}

pub fn deposit_shape(message: InternalMessage<'_>) -> bool {
    message.value_main == 0
}

pub fn outbound(payment: Payment) -> OutboundIntent {
    OutboundIntent {
        input_index: 0,
        destination: payment.destination,
        value_main: 0,
        fuel_fee_shells: payment.reserve_shells,
        extra: vec![CurrencyAmount {
            currency_id: SHELL_CURRENCY_ID,
            amount: payment.amount_shells,
        }],
        method_id: payment.method_id,
        body: Vec::new(),
    }
}
