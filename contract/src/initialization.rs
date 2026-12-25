pub use crate::shared::initialization::initialize;
use crate::shared::initialization::INIT_BYTES;
use crate::state::VaultError;

const DEPLOY_HEADER_BYTES: usize = 288;

/// Reads the init argument section of the AVM ACDP deployment payload.
pub fn deployment_args(body: &[u8]) -> Result<&[u8], VaultError> {
    if body.len() < DEPLOY_HEADER_BYTES || body.get(..4) != Some(b"ACDP") {
        return Err(VaultError::InvalidArguments);
    }
    let name_bytes = body
        .get(264..266)
        .and_then(|bytes| bytes.try_into().ok())
        .map(u16::from_le_bytes)
        .ok_or(VaultError::InvalidArguments)?;
    let salt_bytes = body
        .get(266..268)
        .and_then(|bytes| bytes.try_into().ok())
        .map(u16::from_le_bytes)
        .ok_or(VaultError::InvalidArguments)?;
    let args_bytes = body
        .get(268..272)
        .and_then(|bytes| bytes.try_into().ok())
        .map(u32::from_le_bytes)
        .ok_or(VaultError::InvalidArguments)?;
    if usize::try_from(args_bytes).map_err(|_| VaultError::InvalidArguments)? != INIT_BYTES {
        return Err(VaultError::InvalidArguments);
    }
    let args_start = DEPLOY_HEADER_BYTES
        .checked_add(usize::from(name_bytes))
        .and_then(|start| start.checked_add(usize::from(salt_bytes)))
        .ok_or(VaultError::InvalidArguments)?;
    let args_end = args_start
        .checked_add(INIT_BYTES)
        .ok_or(VaultError::InvalidArguments)?;
    if args_end > body.len() {
        return Err(VaultError::InvalidArguments);
    }
    body.get(args_start..args_end)
        .ok_or(VaultError::InvalidArguments)
}
