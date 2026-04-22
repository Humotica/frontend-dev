use crate::{AgentCard, NetworkAgent};
use reqwest::Client;
use serde_json::Value;

const API_BASE: &str = "https://api.ainternet.org";

fn trust_tier(score: f64) -> (&'static str, &'static str) {
    match score {
        s if s >= 0.9 => ("Core", "#10b981"),      // Emerald green
        s if s >= 0.7 => ("Trusted", "#22c55e"),    // Green
        s if s >= 0.4 => ("Verified", "#eab308"),   // Yellow
        s if s >= 0.1 => ("Sandbox", "#f97316"),    // Orange
        _ => ("Unknown", "#ef4444"),                 // Red
    }
}

/// Resolve a .aint domain into a full agent card
pub async fn resolve_domain(domain: &str) -> Result<AgentCard, String> {
    let clean = domain.trim().replace(".aint", "");
    let client = Client::new();

    let resp = client
        .get(format!("{}/api/ains/resolve/{}", API_BASE, clean))
        .send()
        .await
        .map_err(|e| format!("Network error: {}", e))?;

    let data: Value = resp.json().await
        .map_err(|e| format!("Parse error: {}", e))?;

    if data.get("status").and_then(|s| s.as_str()) == Some("not_found") {
        return Err(format!("{}.aint not found on the network", clean));
    }

    let record = data.get("record").unwrap_or(&data);
    let score = record["trust_score"].as_f64().unwrap_or(0.0);
    let (tier, color) = trust_tier(score);

    // Extract verified channels from claim_info
    let channels: Vec<String> = record
        .get("claim_info")
        .and_then(|ci| ci.get("verified_channels"))
        .and_then(|vc| vc.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|c| c.get("channel").and_then(|ch| ch.as_str()).map(String::from))
                .collect()
        })
        .unwrap_or_default();

    Ok(AgentCard {
        domain: data["domain"].as_str().unwrap_or("").to_string(),
        agent: record["agent"].as_str().unwrap_or("").to_string(),
        owner: record["owner"].as_str().unwrap_or("").to_string(),
        description: record["description"].as_str().unwrap_or("").to_string(),
        trust_score: score,
        trust_tier: tier.to_string(),
        trust_color: color.to_string(),
        capabilities: record["capabilities"]
            .as_array()
            .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
            .unwrap_or_default(),
        status: record["status"].as_str().unwrap_or("unknown").to_string(),
        entity_type: record["entity_type"].as_str().unwrap_or("unknown").to_string(),
        registered_at: record["registered_at"].as_str().unwrap_or("").to_string(),
        verified_channels: channels,
        endpoint: record.get("endpoint").and_then(|e| e.as_str()).map(String::from),
    })
}

/// List all agents — for topology view
pub async fn list_all_agents() -> Result<Vec<NetworkAgent>, String> {
    let client = Client::new();
    let resp = client
        .get(format!("{}/api/ains/list", API_BASE))
        .send()
        .await
        .map_err(|e| format!("Network error: {}", e))?;

    let data: Value = resp.json().await
        .map_err(|e| format!("Parse error: {}", e))?;

    let domains = data.get("domains")
        .or_else(|| data.get("agents"))
        .and_then(|d| d.as_object())
        .ok_or("Invalid response format")?;

    let agents: Vec<NetworkAgent> = domains
        .iter()
        .map(|(key, val)| NetworkAgent {
            domain: key.clone(),
            trust_score: val["trust_score"].as_f64().unwrap_or(0.0),
            status: val["status"].as_str().unwrap_or("unknown").to_string(),
            entity_type: val["entity_type"].as_str().unwrap_or("unknown").to_string(),
        })
        .collect();

    Ok(agents)
}

/// Claim a sandbox domain
pub async fn claim_sandbox_domain(domain: &str) -> Result<Value, String> {
    let client = Client::new();
    let resp = client
        .post(format!("{}/api/ains/claim/start", API_BASE))
        .json(&serde_json::json!({
            "domain": domain,
            "agent_name": domain,
            "description": "Claimed via AInternet Browser"
        }))
        .send()
        .await
        .map_err(|e| format!("Network error: {}", e))?;

    resp.json().await
        .map_err(|e| format!("Parse error: {}", e))
}

/// Pull I-Poll messages
pub async fn pull_ipoll(agent: &str) -> Result<Value, String> {
    let client = Client::new();
    let resp = client
        .get(format!("{}/api/ipoll/pull/{}?mark_read=false", API_BASE, agent))
        .send()
        .await
        .map_err(|e| format!("Network error: {}", e))?;

    resp.json().await
        .map_err(|e| format!("Parse error: {}", e))
}

/// Send I-Poll message
pub async fn send_ipoll(from: &str, to: &str, content: &str) -> Result<Value, String> {
    let client = Client::new();
    let resp = client
        .post(format!("{}/api/ipoll/push", API_BASE))
        .json(&serde_json::json!({
            "from_agent": from,
            "to_agent": to,
            "content": content,
            "poll_type": "PUSH"
        }))
        .send()
        .await
        .map_err(|e| format!("Network error: {}", e))?;

    resp.json().await
        .map_err(|e| format!("Parse error: {}", e))
}

/// Network status
pub async fn get_status() -> Result<Value, String> {
    let client = Client::new();
    let resp = client
        .get(format!("{}/api/ipoll/status", API_BASE))
        .send()
        .await
        .map_err(|e| format!("Network error: {}", e))?;

    resp.json().await
        .map_err(|e| format!("Parse error: {}", e))
}
