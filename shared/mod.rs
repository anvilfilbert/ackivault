// Each guest compiles these rules against its own pinned SDK and authority codec.
pub mod abi;
pub(crate) mod adapter;
pub mod grant;
pub mod initialization;
pub mod state;
