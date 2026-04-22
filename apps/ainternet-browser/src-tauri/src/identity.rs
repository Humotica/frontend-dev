use crate::LocalIdentity;
use ed25519_dalek::SigningKey;
use rand::rngs::OsRng;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Serialize, Deserialize)]
struct StoredIdentity {
    secret_key_hex: String,
    public_key_hex: String,
    domain: String,
    created_at: String,
    claimed: bool,
}

fn identity_path() -> PathBuf {
    let base = dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("ainternet-browser");
    std::fs::create_dir_all(&base).ok();
    base.join("identity.json")
}

pub async fn get_or_create() -> Result<LocalIdentity, String> {
    let path = identity_path();

    // Try loading existing identity
    if path.exists() {
        let data = std::fs::read_to_string(&path)
            .map_err(|e| format!("Failed to read identity: {}", e))?;
        let stored: StoredIdentity = serde_json::from_str(&data)
            .map_err(|e| format!("Failed to parse identity: {}", e))?;

        return Ok(LocalIdentity {
            domain: stored.domain,
            public_key: stored.public_key_hex,
            created_at: stored.created_at,
            claimed: stored.claimed,
        });
    }

    // Generate new Ed25519 keypair — the "Genesis Block" moment
    let mut csprng = OsRng;
    let signing_key = SigningKey::generate(&mut csprng);
    let verifying_key = signing_key.verifying_key();

    let secret_hex = hex::encode(signing_key.to_bytes());
    let public_hex = hex::encode(verifying_key.to_bytes());
    let now = chrono::Utc::now().to_rfc3339();

    let stored = StoredIdentity {
        secret_key_hex: secret_hex,
        public_key_hex: public_hex.clone(),
        domain: String::new(), // Set after claim
        created_at: now.clone(),
        claimed: false,
    };

    let json = serde_json::to_string_pretty(&stored)
        .map_err(|e| format!("Failed to serialize identity: {}", e))?;
    std::fs::write(&path, json)
        .map_err(|e| format!("Failed to write identity: {}", e))?;

    Ok(LocalIdentity {
        domain: String::new(),
        public_key: public_hex,
        created_at: now,
        claimed: false,
    })
}
