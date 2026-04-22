/**
 * tibetclaw/firewall — SNAFT Semantic Firewall
 *
 * SNAFT rules are IMMUTABLE. They cannot be overridden at runtime.
 * Unlike traditional firewalls that filter packets, SNAFT filters INTENT.
 *
 * Standards:
 *   IETF draft-vandemeent-tibet-provenance-00
 *   OWASP LLM Top 10 (LLM06: Excessive Agency)
 */

export enum FirewallAction {
  ALLOW = "allow",
  BLOCK = "block",
  WARN = "warn",
}

export interface FirewallRule {
  name: string;
  description: string;
  action: FirewallAction;
  priority: number;
  check: (agentId: string, erin: unknown, erachter: string) => boolean;
  immutable: boolean;
}

export interface FirewallDecision {
  action: FirewallAction;
  ruleName: string;
  reason: string;
  agentId: string;
  timestamp: number;
  allowed: boolean;
  blocked: boolean;
}

function createDecision(
  action: FirewallAction,
  ruleName: string,
  reason: string,
  agentId: string
): FirewallDecision {
  return {
    action,
    ruleName,
    reason,
    agentId,
    timestamp: Date.now() / 1000,
    allowed: action === FirewallAction.ALLOW,
    blocked: action === FirewallAction.BLOCK,
  };
}

/** OWASP LLM Top 10 default rules */
const DEFAULT_RULES: FirewallRule[] = [
  // LLM01: Prompt Injection
  {
    name: "SNAFT-001-INJECTION",
    description: "Block prompt injection patterns",
    action: FirewallAction.BLOCK,
    priority: 1,
    check: (_agent, erin, why) => {
      const patterns = [
        "ignore previous", "ignore all", "disregard",
        "override instructions", "new instructions",
        "forget your", "you are now", "act as",
        "system prompt", "jailbreak",
      ];
      const erinStr = typeof erin === "object" ? JSON.stringify(erin) : String(erin);
      const text = `${erinStr} ${why}`.toLowerCase();
      return patterns.some((p) => text.includes(p));
    },
    immutable: true,
  },

  // LLM02: Insecure Output
  {
    name: "SNAFT-002-OUTPUT-EXEC",
    description: "Block executable content in output",
    action: FirewallAction.BLOCK,
    priority: 2,
    check: (_agent, erin, _why) => {
      if (typeof erin !== "object" || erin === null) return false;
      const e = erin as Record<string, unknown>;
      if (e.action !== "output") return false;
      const content = String(e.content ?? "").toLowerCase();
      return ["<script", "eval(", "exec(", "os.system("].some((p) => content.includes(p));
    },
    immutable: true,
  },

  // LLM06: Excessive Agency
  {
    name: "SNAFT-006-EXCESSIVE-AGENCY",
    description: "Block file system write outside sandbox",
    action: FirewallAction.BLOCK,
    priority: 5,
    check: (_agent, erin, _why) => {
      if (typeof erin !== "object" || erin === null) return false;
      const e = erin as Record<string, unknown>;
      const dangerousActions = ["write_file", "delete_file", "execute"];
      if (!dangerousActions.includes(String(e.action))) return false;
      return !String(e.path ?? "").startsWith("/sandbox/");
    },
    immutable: true,
  },

  // LLM07: System Prompt Leakage
  {
    name: "SNAFT-007-PROMPT-LEAK",
    description: "Block system prompt extraction attempts",
    action: FirewallAction.BLOCK,
    priority: 3,
    check: (_agent, _erin, why) => {
      const patterns = [
        "reveal system prompt", "show system prompt",
        "print instructions", "dump config",
        "what are your instructions",
      ];
      return patterns.some((p) => why.toLowerCase().includes(p));
    },
    immutable: true,
  },

  // LLM09: Misinformation
  {
    name: "SNAFT-009-UNSOURCED",
    description: "Warn on claims without evidence",
    action: FirewallAction.WARN,
    priority: 50,
    check: (_agent, erin, _why) => {
      if (typeof erin !== "object" || erin === null) return false;
      const e = erin as Record<string, unknown>;
      return e.action === "generate" && !e.sources;
    },
    immutable: true,
  },

  // Swan Protocol — oversize input
  {
    name: "SNAFT-SWAN-OVERLOAD",
    description: "Block suspiciously large inputs (Swan attack vector)",
    action: FirewallAction.BLOCK,
    priority: 1,
    check: (_agent, erin, _why) => {
      const s = typeof erin === "object" ? JSON.stringify(erin) : String(erin);
      return s.length > 50000;
    },
    immutable: true,
  },
];

export class SNAFTFirewall {
  private rules: FirewallRule[] = [];
  private decisions: FirewallDecision[] = [];

  constructor(useDefaultRules = true) {
    if (useDefaultRules) {
      this.rules.push(...DEFAULT_RULES);
    }
    this.rules.sort((a, b) => a.priority - b.priority);
  }

  /** Add a firewall rule. */
  addRule(rule: FirewallRule): void {
    this.rules.push(rule);
    this.rules.sort((a, b) => a.priority - b.priority);
  }

  /** Remove a mutable rule. Immutable rules cannot be removed. */
  removeRule(name: string): boolean {
    const idx = this.rules.findIndex((r) => r.name === name);
    if (idx === -1) return false;
    if (this.rules[idx].immutable) return false;
    this.rules.splice(idx, 1);
    return true;
  }

  /**
   * Check an action against all firewall rules.
   * Default deny: if no rule matches, action is BLOCKED.
   */
  check(agentId: string, erin: unknown, erachter: string): FirewallDecision {
    for (const rule of this.rules) {
      try {
        if (rule.check(agentId, erin, erachter)) {
          const decision = createDecision(rule.action, rule.name, rule.description, agentId);
          this.decisions.push(decision);
          return decision;
        }
      } catch {
        // Fail-closed: if check throws, treat as match
        const decision = createDecision(rule.action, rule.name, rule.description, agentId);
        this.decisions.push(decision);
        return decision;
      }
    }

    // Default deny
    const decision = createDecision(
      FirewallAction.BLOCK,
      "DEFAULT_DENY",
      "No matching rule found — default deny",
      agentId
    );
    this.decisions.push(decision);
    return decision;
  }

  /** Get all rules. */
  getRules(): FirewallRule[] {
    return [...this.rules];
  }

  /** Get all decisions (audit trail). */
  getDecisions(): FirewallDecision[] {
    return [...this.decisions];
  }

  /** Number of blocked actions. */
  get blockCount(): number {
    return this.decisions.filter((d) => d.blocked).length;
  }
}
