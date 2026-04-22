/**
 * tibetclaw/provenance — TIBET Provenance Chain
 *
 * Every action generates a cryptographic TIBET token with four semantic dimensions:
 *
 *   ERIN      — What's in it (the action/content)
 *   ERAAN     — What's attached (dependencies, references)
 *   EROMHEEN  — What's around it (context, environment)
 *   ERACHTER  — What's behind it (intent — WHY this action)
 *
 * Tokens are chained: each token references its parent's hash.
 * Break the chain = detected. Tamper with a token = detected.
 *
 * Standards:
 *   IETF draft-vandemeent-tibet-provenance-00
 */

import { createHash, randomUUID } from "crypto";

export interface TIBETToken {
  tokenId: string;
  parentId: string | null;
  agentId: string;
  timestamp: number;
  erin: unknown;
  eraan: string[];
  eromheen: Record<string, unknown>;
  erachter: string;
  tokenHash: string;
  chainIndex: number;
}

export class ProvenanceChain {
  private tokens: TIBETToken[] = [];
  private genesisHash: string;

  constructor() {
    this.genesisHash = this.computeHash("TIBET_GENESIS_BLOCK");
  }

  /**
   * Record an action in the provenance chain.
   */
  record(params: {
    agentId: string;
    erin: unknown;
    eraan?: string[];
    eromheen?: Record<string, unknown>;
    erachter?: string;
  }): TIBETToken {
    const parentId = this.tokens.length > 0 ? this.tokens[this.tokens.length - 1].tokenId : null;
    const parentHash =
      this.tokens.length > 0 ? this.tokens[this.tokens.length - 1].tokenHash : this.genesisHash;

    const token: TIBETToken = {
      tokenId: randomUUID(),
      parentId,
      agentId: params.agentId,
      timestamp: Date.now() / 1000,
      erin: params.erin,
      eraan: params.eraan ?? [],
      eromheen: params.eromheen ?? {},
      erachter: params.erachter ?? "",
      tokenHash: "",
      chainIndex: this.tokens.length,
    };

    const hashInput = JSON.stringify(
      {
        parent_hash: parentHash,
        token_id: token.tokenId,
        agent_id: token.agentId,
        timestamp: token.timestamp,
        erin: String(token.erin),
        eraan: token.eraan,
        eromheen: token.eromheen,
        erachter: token.erachter,
      },
      Object.keys({
        agent_id: 0,
        eraan: 0,
        erachter: 0,
        erin: 0,
        eromheen: 0,
        parent_hash: 0,
        timestamp: 0,
        token_id: 0,
      }).sort()
    );
    token.tokenHash = this.computeHash(hashInput);

    this.tokens.push(token);
    return token;
  }

  /**
   * Verify the entire chain is intact.
   */
  verify(): boolean {
    if (this.tokens.length === 0) return true;

    let prevHash = this.genesisHash;

    for (const token of this.tokens) {
      const hashInput = JSON.stringify(
        {
          parent_hash: prevHash,
          token_id: token.tokenId,
          agent_id: token.agentId,
          timestamp: token.timestamp,
          erin: String(token.erin),
          eraan: token.eraan,
          eromheen: token.eromheen,
          erachter: token.erachter,
        },
        Object.keys({
          agent_id: 0,
          eraan: 0,
          erachter: 0,
          erin: 0,
          eromheen: 0,
          parent_hash: 0,
          timestamp: 0,
          token_id: 0,
        }).sort()
      );
      const expectedHash = this.computeHash(hashInput);

      if (token.tokenHash !== expectedHash) return false;
      prevHash = token.tokenHash;
    }

    return true;
  }

  /** All tokens in the chain. */
  getTokens(): TIBETToken[] {
    return [...this.tokens];
  }

  /** Number of tokens. */
  get length(): number {
    return this.tokens.length;
  }

  /** Most recent token. */
  get lastToken(): TIBETToken | null {
    return this.tokens.length > 0 ? this.tokens[this.tokens.length - 1] : null;
  }

  /** Get tokens for a specific agent. */
  agentTokens(agentId: string): TIBETToken[] {
    return this.tokens.filter((t) => t.agentId === agentId);
  }

  /** Export chain as JSON. */
  export(): string {
    return JSON.stringify(this.tokens, null, 2);
  }

  private computeHash(data: string): string {
    return createHash("sha256").update(data).digest("hex");
  }
}
