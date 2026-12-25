#![forbid(unsafe_code)]

#[path = "../../contract/src/abi.rs"]
pub mod abi;
#[path = "../../contract/src/adapter.rs"]
mod adapter;
#[path = "../../contract/src/grant.rs"]
pub mod grant;
#[path = "../../contract/src/initialization.rs"]
pub mod initialization;
#[path = "../../contract/src/state.rs"]
pub mod state;
use avm_contract_sdk::{Contract, MessageInput, MessageOutput};
mod protocol;

pub struct AckiVault;

impl Contract for AckiVault {
    fn init(input: MessageInput<'_>) -> MessageOutput {
        adapter::initialize(input)
    }

    fn process_message(input: MessageInput<'_>) -> MessageOutput {
        adapter::process_message(input)
    }
}

avm_contract_sdk::export_message_contract!(AckiVault, arena_bytes = 262_144);
