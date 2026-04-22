/**
 * TibetClaw — Trust-First Agent Framework
 *
 * The trust kernel that agentic AI is missing.
 *
 * Core principles:
 *   1. Audit is a PRECONDITION, not an observation
 *   2. Trust is EARNED through behavior (FIR/A), not assigned by config
 *   3. Every action generates a cryptographic TIBET token
 *   4. SNAFT firewall rules are IMMUTABLE
 *   5. Identity is INTENT-based (JIS), not credential-based
 *
 * Standards:
 *   IETF draft-vandemeent-tibet-provenance-00
 *   IETF draft-vandemeent-jis-identity-00
 *   OWASP LLM Top 10 awareness
 *
 * One love, one fAmIly.
 */

export { ProvenanceChain } from "./provenance";
export type { TIBETToken } from "./provenance";

export { TrustKernel, TrustAction, getTrustBand, isHealthy } from "./trust";
export type { TrustScore, TrustEvent, TrustKernelOptions, TrustBand } from "./trust";

export { SNAFTFirewall, FirewallAction } from "./firewall";
export type { FirewallRule, FirewallDecision } from "./firewall";

export { Orchestrator, TaskStatus } from "./orchestrator";
export type { AgentConfig, TaskResult } from "./orchestrator";

export { SkillRegistry, defineSkill } from "./skills";
export type { SkillManifest, SkillResult } from "./skills";

export const VERSION = "0.3.0";
