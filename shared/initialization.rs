use crate::protocol::{decode_agent, valid_agent, AGENT_BYTES};
use crate::state::{decode_recipient, VaultError, VaultState, MAX_RECIPIENTS, RECIPIENT_BYTES};

const RECIPIENTS_OFFSET: usize = AGENT_BYTES + 21;
pub(crate) const INIT_BYTES: usize = RECIPIENTS_OFFSET + MAX_RECIPIENTS * RECIPIENT_BYTES;

pub fn initialize(
    owner_key: [u8; 32],
    args: &[u8],
    block_time: u32,
) -> Result<VaultState, VaultError> {
    if args.len() != INIT_BYTES {
        return Err(VaultError::InvalidArguments);
    }
    if owner_key == [0; 32] {
        return Err(VaultError::InvalidOwnerKey);
    }
    let agent = decode_agent(&args[..AGENT_BYTES]).ok_or(VaultError::InvalidArguments)?;
    if !valid_agent(&agent, &owner_key) {
        return Err(VaultError::InvalidAgentKey);
    }
    let fields = &args[AGENT_BYTES..RECIPIENTS_OFFSET];
    let expires_at = u32::from_le_bytes(
        fields[..4]
            .try_into()
            .map_err(|_| VaultError::InvalidArguments)?,
    );
    if expires_at <= block_time {
        return Err(VaultError::InvalidExpiry);
    }
    let cap = u128::from_le_bytes(
        fields[4..20]
            .try_into()
            .map_err(|_| VaultError::InvalidArguments)?,
    );
    if cap == 0 {
        return Err(VaultError::InvalidCap);
    }
    let recipient_count = usize::from(fields[20]);
    if !(1..=MAX_RECIPIENTS).contains(&recipient_count) {
        return Err(VaultError::InvalidRecipientCount);
    }
    let mut recipients = Vec::with_capacity(recipient_count);
    for index in 0..recipient_count {
        let start = RECIPIENTS_OFFSET + index * RECIPIENT_BYTES;
        let recipient = decode_recipient(&args[start..start + RECIPIENT_BYTES])?;
        if recipients
            .iter()
            .any(|prior: &crate::state::Recipient| prior.address == recipient.address)
        {
            return Err(VaultError::DuplicateRecipient);
        }
        recipients.push(recipient);
    }
    let unused_start = RECIPIENTS_OFFSET + recipient_count * RECIPIENT_BYTES;
    if args[unused_start..].iter().any(|byte| *byte != 0) {
        return Err(VaultError::InvalidArguments);
    }
    Ok(VaultState {
        owner_key,
        agent,
        expires_at,
        cap,
        spent: 0,
        revoked: false,
        owner_nonce_present: false,
        owner_nonce: 0,
        agent_nonce_present: false,
        agent_nonce: 0,
        recipients,
    })
}
