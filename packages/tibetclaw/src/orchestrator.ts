/**
 * tibetclaw/orchestrator — Trust-First Agent Orchestrator
 *
 * Wires together the three pillars:
 *   1. TrustKernel  — FIR/A behavioral trust
 *   2. ProvenanceChain — TIBET tokens
 *   3. SNAFTFirewall — Semantic firewall
 *
 * Every agent action follows:
 *   trust.check → firewall.check → execute → provenance.record → trust.update
 *
 * Standards:
 *   IETF draft-vandemeent-tibet-provenance-00
 *   IETF draft-vandemeent-jis-identity-00
 *   OWASP LLM Top 10
 */

import { TrustKernel, TrustScore, getTrustBand } from "./trust";
import { ProvenanceChain, TIBETToken } from "./provenance";
import { SNAFTFirewall, FirewallAction, FirewallDecision } from "./firewall";

export enum TaskStatus {
  SUCCESS = "success",
  FAILED = "failed",
  BLOCKED = "blocked",
  UNTRUSTED = "untrusted",
  ERROR = "error",
}

export interface AgentConfig {
  agentId: string;
  handler: (task: unknown) => unknown | Promise<unknown>;
  description: string;
  initialTrust: number;
  allowedActions?: string[];
  metadata: Record<string, unknown>;
}

export interface TaskResult {
  status: TaskStatus;
  output: unknown;
  error: string | null;
  agentId: string | null;
  tibetToken: TIBETToken | null;
  trustScore: TrustScore | null;
  firewallDecision: FirewallDecision | null;
  duration: number;
  success: boolean;
}

export class Orchestrator {
  readonly trust: TrustKernel;
  readonly firewall: SNAFTFirewall;
  readonly provenance: ProvenanceChain;

  private agents: Map<string, AgentConfig> = new Map();
  private results: TaskResult[] = [];

  constructor(options?: {
    trustKernel?: TrustKernel;
    firewall?: SNAFTFirewall;
    provenance?: ProvenanceChain;
  }) {
    this.trust =
      options?.trustKernel ??
      new TrustKernel({
        onReset: (id) => this.onAgentReset(id),
        onBan: (id) => this.onAgentBan(id),
      });
    this.firewall = options?.firewall ?? new SNAFTFirewall(true);
    this.provenance = options?.provenance ?? new ProvenanceChain();
  }

  /**
   * Register an agent with the orchestrator.
   */
  register(
    agentId: string,
    handler: (task: unknown) => unknown | Promise<unknown>,
    options?: {
      description?: string;
      initialTrust?: number;
      allowedActions?: string[];
      metadata?: Record<string, unknown>;
    }
  ): AgentConfig {
    const config: AgentConfig = {
      agentId,
      handler,
      description: options?.description ?? "",
      initialTrust: options?.initialTrust ?? 0.5,
      allowedActions: options?.allowedActions,
      metadata: options?.metadata ?? {},
    };

    this.agents.set(agentId, config);
    this.trust.register(agentId, config.initialTrust);

    // Add ALLOW rule for this agent (low priority, after SNAFT rules)
    this.firewall.addRule({
      name: `ALLOW_${agentId}`,
      description: `Allow registered agent '${agentId}' to execute`,
      action: FirewallAction.ALLOW,
      priority: 500,
      check: (a) => a === agentId,
      immutable: false,
    });

    this.provenance.record({
      agentId,
      erin: { action: "register", description: config.description },
      eraan: [],
      eromheen: { initialTrust: config.initialTrust },
      erachter: `Agent '${agentId}' registered: ${config.description}`,
    });

    return config;
  }

  /**
   * Execute a task through the trust-first pipeline.
   */
  async run(
    agentId: string,
    task: unknown,
    options?: {
      intent?: string;
      context?: Record<string, unknown>;
      dependencies?: string[];
    }
  ): Promise<TaskResult> {
    const startTime = Date.now();
    const intent = options?.intent ?? "";
    const context = options?.context ?? {};
    const dependencies = options?.dependencies ?? [];

    // --- STEP 1: Trust Gate ---
    if (!this.trust.check(agentId)) {
      const score = this.trust.getScore(agentId);
      const token = this.provenance.record({
        agentId,
        erin: { action: "blocked", task: String(task).slice(0, 200) },
        eraan: dependencies,
        eromheen: { ...context, blocked_reason: "trust_too_low" },
        erachter: intent,
      });
      const result: TaskResult = {
        status: TaskStatus.UNTRUSTED,
        output: null,
        error: `Agent '${agentId}' trust too low: ${score.score.toFixed(2)} (${getTrustBand(score)})`,
        agentId,
        tibetToken: token,
        trustScore: score,
        firewallDecision: null,
        duration: (Date.now() - startTime) / 1000,
        success: false,
      };
      this.results.push(result);
      return result;
    }

    // --- STEP 2: Firewall Gate ---
    const fwDecision = this.firewall.check(agentId, task, intent);

    if (fwDecision.blocked) {
      this.trust.penalize(agentId, `firewall_block: ${fwDecision.ruleName}`, 0.1);
      const token = this.provenance.record({
        agentId,
        erin: { action: "firewall_blocked", task: String(task).slice(0, 200) },
        eraan: dependencies,
        eromheen: { ...context, firewall_rule: fwDecision.ruleName },
        erachter: intent,
      });
      const result: TaskResult = {
        status: TaskStatus.BLOCKED,
        output: null,
        error: `Firewall BLOCKED by ${fwDecision.ruleName}: ${fwDecision.reason}`,
        agentId,
        tibetToken: token,
        trustScore: this.trust.getScore(agentId),
        firewallDecision: fwDecision,
        duration: (Date.now() - startTime) / 1000,
        success: false,
      };
      this.results.push(result);
      return result;
    }

    // --- STEP 3: Execute ---
    try {
      const config = this.agents.get(agentId);
      if (!config) throw new Error(`Agent '${agentId}' not registered`);

      const output = await config.handler(task);

      const token = this.provenance.record({
        agentId,
        erin: {
          action: "execute",
          task: String(task).slice(0, 200),
          result: String(output).slice(0, 200),
        },
        eraan: dependencies,
        eromheen: context,
        erachter: intent,
      });
      this.trust.reward(agentId, "task_completed", 0.02);

      const result: TaskResult = {
        status: TaskStatus.SUCCESS,
        output,
        error: null,
        agentId,
        tibetToken: token,
        trustScore: this.trust.getScore(agentId),
        firewallDecision: fwDecision,
        duration: (Date.now() - startTime) / 1000,
        success: true,
      };
      this.results.push(result);
      return result;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      const token = this.provenance.record({
        agentId,
        erin: { action: "error", task: String(task).slice(0, 200), error },
        eraan: dependencies,
        eromheen: context,
        erachter: intent,
      });
      this.trust.penalize(agentId, `task_error: ${error.slice(0, 100)}`, 0.05);

      const result: TaskResult = {
        status: TaskStatus.ERROR,
        output: null,
        error,
        agentId,
        tibetToken: token,
        trustScore: this.trust.getScore(agentId),
        firewallDecision: fwDecision,
        duration: (Date.now() - startTime) / 1000,
        success: false,
      };
      this.results.push(result);
      return result;
    }
  }

  /** Get all agent trust scores as a plain object. */
  trustScores(): Record<string, { score: number; band: string; healthy: boolean }> {
    const out: Record<string, { score: number; band: string; healthy: boolean }> = {};
    for (const [id, score] of this.trust.scores()) {
      out[id] = {
        score: Math.round(score.score * 10000) / 10000,
        band: getTrustBand(score),
        healthy: !score.banned && score.score >= 0.3,
      };
    }
    return out;
  }

  /** Is the provenance chain intact? */
  get chainVerified(): boolean {
    return this.provenance.verify();
  }

  /** All task results. */
  getResults(): TaskResult[] {
    return [...this.results];
  }

  private onAgentReset(agentId: string): void {
    this.provenance.record({
      agentId: "orchestrator",
      erin: { action: "agent_reset", target: agentId },
      erachter: `Swan Protocol: Agent '${agentId}' trust dropped below threshold — RESET`,
    });
  }

  private onAgentBan(agentId: string): void {
    this.provenance.record({
      agentId: "orchestrator",
      erin: { action: "agent_banned", target: agentId },
      erachter: `Agent '${agentId}' permanently banned — requires human intervention`,
    });
  }
}
