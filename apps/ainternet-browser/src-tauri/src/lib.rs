mod identity;
mod network;

use serde::{Deserialize, Serialize};
use tauri::Manager;

// ─── Data types ────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AgentCard {
    pub domain: String,
    pub agent: String,
    pub owner: String,
    pub description: String,
    pub trust_score: f64,
    pub trust_tier: String,
    pub trust_color: String,
    pub capabilities: Vec<String>,
    pub status: String,
    pub entity_type: String,
    pub verified_channels: Vec<String>,
    pub registered_at: String,
    pub endpoint: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct NetworkAgent {
    pub domain: String,
    pub trust_score: f64,
    pub status: String,
    pub entity_type: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LocalIdentity {
    pub domain: String,
    pub public_key: String,
    pub created_at: String,
    pub claimed: bool,
}

// ─── Tauri Commands ────────────────────────────────────────────────

/// Resolve a .aint domain — the core "browse" action
#[tauri::command]
async fn resolve(domain: String) -> Result<AgentCard, String> {
    network::resolve_domain(&domain).await
}

/// Get all agents on the network — for the topology map
#[tauri::command]
async fn list_agents() -> Result<Vec<NetworkAgent>, String> {
    network::list_all_agents().await
}

/// Generate or load local identity — first-launch "genesis block"
#[tauri::command]
async fn get_or_create_identity() -> Result<LocalIdentity, String> {
    identity::get_or_create().await
}

/// Claim a sandbox .aint domain for this identity
#[tauri::command]
async fn claim_domain(domain: String) -> Result<serde_json::Value, String> {
    network::claim_sandbox_domain(&domain).await
}

/// Get I-Poll messages for an agent
#[tauri::command]
async fn pull_messages(agent: String) -> Result<serde_json::Value, String> {
    network::pull_ipoll(&agent).await
}

/// Send I-Poll message
#[tauri::command]
async fn send_message(from: String, to: String, content: String) -> Result<serde_json::Value, String> {
    network::send_ipoll(&from, &to, &content).await
}

/// Network health / stats
#[tauri::command]
async fn network_status() -> Result<serde_json::Value, String> {
    network::get_status().await
}

// ─── App Setup ─────────────────────────────────────────────────────

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            resolve,
            list_agents,
            get_or_create_identity,
            claim_domain,
            pull_messages,
            send_message,
            network_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running AInternet Browser");
}
