#![forbid(unsafe_code)]
//! Stand fixture. Count only the SHELL in the message, independently of reserve credits and rent.
use avm_contract_sdk::{
    Caller, CanonicalMessage, Contract, MessageInput, MessageOutput, StateUpdate,
};

struct Receipt;

impl Contract for Receipt {
    fn init(_: MessageInput<'_>) -> MessageOutput {
        MessageOutput::success(StateUpdate::FullReplace(vec![0; 24]))
    }

    fn process_message(input: MessageInput<'_>) -> MessageOutput {
        let (Caller::Internal(source), CanonicalMessage::Internal(msg)) =
            (input.caller, input.message)
        else {
            return MessageOutput::failure(1001);
        };
        if source != msg.source
            || msg.method_id != 0xe940_cf11_4abd_d07a
            || !msg.body.is_empty()
            || msg.is_callback()
            || msg.is_deploy()
            || msg.has_callback_request()
            || msg.event_reads.is_some()
        {
            return MessageOutput::failure(1002);
        }
        let mut extra = msg.extra.iter();
        let Some(value) = extra.next() else {
            return MessageOutput::failure(1003);
        };
        if extra.next().is_some() || value.currency_id != 2 || value.amount == 0 {
            return MessageOutput::failure(1003);
        }
        let Ok(bytes) = <[u8; 24]>::try_from(input.state) else {
            return MessageOutput::failure(1000);
        };
        let (amount, count) = bytes.split_at(16);
        let (Ok(amount), Ok(count)) = (amount.try_into(), count.try_into()) else {
            return MessageOutput::failure(1000);
        };
        let Some(total) = u128::from_le_bytes(amount).checked_add(value.amount) else {
            return MessageOutput::failure(1004);
        };
        let Some(transfers) = u64::from_le_bytes(count).checked_add(1) else {
            return MessageOutput::failure(1004);
        };
        let mut state = total.to_le_bytes().to_vec();
        state.extend(transfers.to_le_bytes());
        MessageOutput::success(StateUpdate::FullReplace(state))
    }
}

avm_contract_sdk::export_message_contract!(Receipt, arena_bytes = 262_144);
