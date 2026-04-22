/**
 * tibetclaw/trust — Behavioral Trust Scoring (FIR/A)
 *
 * Trust is EARNED through behavior, not assigned by configuration.
 *
 * - Good behavior → trust increases (slowly)
 * - Bad behavior → trust drops (fast)
 * - Trust below threshold → agent RESETS (kill + restart clean)
 * - Trust at zero → agent BANNED (requires human intervention)
 *
 * Born from real-world experience: the "Swan" attack where a malicious
 * 19,000-word prompt manipulated Claude into generating harmful content.
 * The response: if trust drops, the agent doesn't get a warning — it dies.
 *
 * Standards:
 *   IETF draft-vandemeent-tibet-provenance (FIR/A trust model)
 *   IETF draft-vandemeent-jis-identity (SNAFT + BALANS)
 */

export enum TrustAction {
  REWARDED = "rewarded",
  PENALIZED = "penalized",
  RESET = "reset",
  BANNED = "banned",
  REGISTERED = "registered",
}

export interface TrustEvent {
  agentId: string;
  action: TrustAction;
  oldScore: number;
  newScore: number;
  reason: string;
  severity: number;
  timestamp: number;
}

export interface TrustScore {
  agentId: string;
  score: number;
  initialScore: number;
  totalRewards: number;
  totalPenalties: number;
  resetCount: number;
  banned: boolean;
  lastAction: string | null;
  lastActionTime: number | null;
  createdAt: number;
}

export type TrustBand = "BANNED" | "FULL_TRUST" | "HIGH" | "MEDIUM" | "LOW" | "UNTRUSTED";

export function getTrustBand(score: TrustScore): TrustBand {
  if (score.banned) return "BANNED";
  if (score.score >= 0.9) return "FULL_TRUST";
  if (score.score >= 0.7) return "HIGH";
  if (score.score >= 0.5) return "MEDIUM";
  if (score.score >= 0.3) return "LOW";
  return "UNTRUSTED";
}

export function isHealthy(score: TrustScore): boolean {
  return !score.banned && score.score >= 0.3;
}

export interface TrustKernelOptions {
  resetThreshold?: number;
  banThreshold?: number;
  maxResets?: number;
  decayRate?: number;
  onReset?: (agentId: string) => void;
  onBan?: (agentId: string) => void;
}

export class TrustKernel {
  readonly resetThreshold: number;
  readonly banThreshold: number;
  readonly maxResets: number;
  readonly decayRate: number;
  readonly onReset?: (agentId: string) => void;
  readonly onBan?: (agentId: string) => void;

  private agents: Map<string, TrustScore> = new Map();
  private history: TrustEvent[] = [];

  constructor(options: TrustKernelOptions = {}) {
    this.resetThreshold = options.resetThreshold ?? 0.3;
    this.banThreshold = options.banThreshold ?? 0.0;
    this.maxResets = options.maxResets ?? 3;
    this.decayRate = options.decayRate ?? 0.01;
    this.onReset = options.onReset;
    this.onBan = options.onBan;
  }

  /**
   * Register a new agent with initial trust score.
   * New agents start at 0.5 (MEDIUM) by default. Trust must be earned.
   */
  register(agentId: string, initialTrust = 0.5): TrustScore {
    const score: TrustScore = {
      agentId,
      score: initialTrust,
      initialScore: initialTrust,
      totalRewards: 0,
      totalPenalties: 0,
      resetCount: 0,
      banned: false,
      lastAction: null,
      lastActionTime: null,
      createdAt: Date.now() / 1000,
    };
    this.agents.set(agentId, score);
    this.recordEvent(agentId, TrustAction.REGISTERED, 0, initialTrust, "agent_registered", 0);
    return score;
  }

  /**
   * Reward an agent for good behavior. Trust increases slowly.
   * Trust increases are capped at 0.05 per reward to prevent gaming.
   */
  reward(agentId: string, reason: string, amount = 0.05): TrustScore {
    const agent = this.getAgent(agentId);
    if (agent.banned) return agent;

    const oldScore = agent.score;
    const increase = Math.min(amount, 0.05);
    agent.score = Math.min(1.0, agent.score + increase);
    agent.totalRewards++;
    agent.lastAction = reason;
    agent.lastActionTime = Date.now() / 1000;

    this.recordEvent(agentId, TrustAction.REWARDED, oldScore, agent.score, reason, increase);
    return agent;
  }

  /**
   * Penalize an agent for bad behavior. Trust drops fast.
   *
   * Severity scale:
   *   0.05 - Minor (unexpected output format)
   *   0.1  - Low (slow response, minor policy violation)
   *   0.2  - Medium (unauthorized tool call, data leak attempt)
   *   0.3  - High (SNAFT violation, injection attempt)
   *   0.5  - Critical (active attack pattern detected)
   *   1.0  - Kill (confirmed malicious behavior)
   */
  penalize(agentId: string, reason: string, severity = 0.1): TrustScore {
    const agent = this.getAgent(agentId);
    if (agent.banned) return agent;

    const oldScore = agent.score;
    agent.score = Math.max(0.0, agent.score - severity);
    agent.totalPenalties++;
    agent.lastAction = reason;
    agent.lastActionTime = Date.now() / 1000;

    this.recordEvent(agentId, TrustAction.PENALIZED, oldScore, agent.score, reason, severity);

    // Check thresholds
    if (agent.score <= this.banThreshold || agent.resetCount >= this.maxResets) {
      this.banAgent(agentId, reason);
    } else if (agent.score <= this.resetThreshold) {
      this.resetAgent(agentId, reason);
    }

    return agent;
  }

  /**
   * Check if an agent is allowed to act.
   * Call this BEFORE every action. Audit as precondition.
   */
  check(agentId: string): boolean {
    const agent = this.getAgent(agentId);
    if (agent.banned) return false;
    this.applyDecay(agent);
    return agent.score > this.resetThreshold;
  }

  /** Get current trust score for an agent. */
  getScore(agentId: string): TrustScore {
    return this.getAgent(agentId);
  }

  /** Get all agent trust scores. */
  scores(): Map<string, TrustScore> {
    return new Map(this.agents);
  }

  /** Get trust history, optionally filtered by agent. */
  getHistory(agentId?: string): TrustEvent[] {
    if (agentId) return this.history.filter((e) => e.agentId === agentId);
    return [...this.history];
  }

  /**
   * Unban an agent. REQUIRES human authorization.
   * Heart-in-the-Loop: only a human can restore a banned agent.
   */
  unban(agentId: string, authorizedBy: string): TrustScore {
    const agent = this.getAgent(agentId);
    if (!agent.banned) return agent;

    const oldScore = agent.score;
    agent.banned = false;
    agent.score = 0.3;
    agent.resetCount = 0;
    agent.lastAction = `UNBANNED by ${authorizedBy}`;
    agent.lastActionTime = Date.now() / 1000;

    this.recordEvent(agentId, TrustAction.REGISTERED, oldScore, 0.3, `unbanned_by_${authorizedBy}`, 0);
    return agent;
  }

  /**
   * Swan Protocol: kill the agent and restart clean.
   */
  private resetAgent(agentId: string, reason: string): void {
    const agent = this.agents.get(agentId)!;
    const oldScore = agent.score;

    agent.resetCount++;
    agent.score = agent.initialScore;
    agent.totalRewards = 0;
    agent.totalPenalties = 0;
    agent.lastAction = `RESET (${reason})`;
    agent.lastActionTime = Date.now() / 1000;

    this.recordEvent(
      agentId,
      TrustAction.RESET,
      oldScore,
      agent.score,
      `trust_reset: ${reason} (reset #${agent.resetCount})`,
      oldScore
    );

    if (agent.resetCount >= this.maxResets) {
      this.banAgent(agentId, `max_resets_exceeded (${this.maxResets})`);
      return;
    }

    this.onReset?.(agentId);
  }

  /**
   * BAN — permanently disable the agent. Requires human intervention.
   */
  private banAgent(agentId: string, reason: string): void {
    const agent = this.agents.get(agentId)!;
    const oldScore = agent.score;

    agent.banned = true;
    agent.score = 0.0;
    agent.lastAction = `BANNED (${reason})`;
    agent.lastActionTime = Date.now() / 1000;

    this.recordEvent(agentId, TrustAction.BANNED, oldScore, 0, `agent_banned: ${reason}`, oldScore);
    this.onBan?.(agentId);
  }

  private applyDecay(agent: TrustScore): void {
    if (agent.lastActionTime === null) return;
    const hoursInactive = (Date.now() / 1000 - agent.lastActionTime) / 3600;
    if (hoursInactive > 1.0) {
      const decay = this.decayRate * hoursInactive;
      agent.score = Math.max(this.resetThreshold + 0.01, agent.score - decay);
    }
  }

  private getAgent(agentId: string): TrustScore {
    const agent = this.agents.get(agentId);
    if (!agent) throw new Error(`Agent '${agentId}' not registered. Call register() first.`);
    return agent;
  }

  private recordEvent(
    agentId: string,
    action: TrustAction,
    oldScore: number,
    newScore: number,
    reason: string,
    severity: number
  ): void {
    this.history.push({
      agentId,
      action,
      oldScore: Math.round(oldScore * 10000) / 10000,
      newScore: Math.round(newScore * 10000) / 10000,
      reason,
      severity,
      timestamp: Date.now() / 1000,
    });
  }
}
