/**
 * tibetclaw/skills — TIBET-Signed Skill System
 *
 * Skills are self-contained units of agent capability — like OpenClaw skills,
 * but with cryptographic provenance and trust gating built in.
 *
 * This prevents the OpenClaw "ClawHavoc" problem (341 malicious skills)
 * by making every skill's origin, intent, and dependencies verifiable.
 */

import { createHash } from "crypto";
import { ProvenanceChain, TIBETToken } from "./provenance";

export interface SkillManifest {
  name: string;
  description: string;
  author: string;
  version: string;
  minTrust: number;
  dependencies: string[];
  createdAt: number;
  manifestHash: string;
}

export interface SkillResult {
  name: string;
  output: unknown;
  error: string | null;
  success: boolean;
  tibetToken: TIBETToken | null;
  duration: number;
}

function computeManifestHash(manifest: Omit<SkillManifest, "manifestHash">): string {
  const data = JSON.stringify(
    {
      name: manifest.name,
      description: manifest.description,
      author: manifest.author,
      version: manifest.version,
      min_trust: manifest.minTrust,
      dependencies: manifest.dependencies,
      created_at: manifest.createdAt,
    },
    Object.keys({
      author: 0,
      created_at: 0,
      dependencies: 0,
      description: 0,
      min_trust: 0,
      name: 0,
      version: 0,
    }).sort()
  );
  return createHash("sha256").update(data).digest("hex");
}

/**
 * Define a TIBET-signed skill.
 */
export function defineSkill(
  options: {
    name: string;
    description?: string;
    author?: string;
    version?: string;
    minTrust?: number;
    dependencies?: string[];
  },
  handler: (input?: unknown) => unknown
): { manifest: SkillManifest; handler: (input?: unknown) => unknown } {
  const manifest: SkillManifest = {
    name: options.name,
    description: options.description ?? "",
    author: options.author ?? "unknown",
    version: options.version ?? "1.0.0",
    minTrust: options.minTrust ?? 0.5,
    dependencies: options.dependencies ?? [],
    createdAt: Date.now() / 1000,
    manifestHash: "",
  };
  manifest.manifestHash = computeManifestHash(manifest);

  return { manifest, handler };
}

export class SkillRegistry {
  private skills: Map<string, (input?: unknown) => unknown> = new Map();
  private manifests: Map<string, SkillManifest> = new Map();
  readonly provenance: ProvenanceChain;

  constructor(provenance?: ProvenanceChain) {
    this.provenance = provenance ?? new ProvenanceChain();
  }

  /**
   * Register a TIBET-signed skill.
   */
  register(skill: { manifest: SkillManifest; handler: (input?: unknown) => unknown }): SkillManifest {
    const { manifest, handler } = skill;

    // Verify manifest integrity
    const expected = computeManifestHash(manifest);
    if (manifest.manifestHash !== expected) {
      throw new Error(
        `Skill '${manifest.name}' manifest has been tampered with! ` +
          `Expected ${expected.slice(0, 16)}..., got ${manifest.manifestHash.slice(0, 16)}...`
      );
    }

    this.skills.set(manifest.name, handler);
    this.manifests.set(manifest.name, manifest);

    this.provenance.record({
      agentId: manifest.author,
      erin: { action: "skill_registered", skill: manifest.name, version: manifest.version },
      eraan: manifest.dependencies,
      eromheen: { manifestHash: manifest.manifestHash },
      erachter: `Register skill '${manifest.name}': ${manifest.description}`,
    });

    return manifest;
  }

  /**
   * Invoke a registered skill with trust check and provenance.
   */
  invoke(name: string, inputData?: unknown, agentId = "system", trustScore = 1.0): SkillResult {
    if (!this.skills.has(name)) {
      return { name, output: null, error: `Skill '${name}' not found`, success: false, tibetToken: null, duration: 0 };
    }

    const manifest = this.manifests.get(name)!;
    const startTime = Date.now();

    // Trust gate
    if (trustScore < manifest.minTrust) {
      const token = this.provenance.record({
        agentId,
        erin: { action: "skill_blocked", skill: name, trust: trustScore, required: manifest.minTrust },
        erachter: `Skill '${name}' requires trust >= ${manifest.minTrust}`,
      });
      return {
        name,
        output: null,
        error: `Trust too low: ${trustScore.toFixed(2)} < ${manifest.minTrust.toFixed(2)}`,
        success: false,
        tibetToken: token,
        duration: (Date.now() - startTime) / 1000,
      };
    }

    // Execute
    try {
      const handler = this.skills.get(name)!;
      const output = handler(inputData);

      const token = this.provenance.record({
        agentId,
        erin: {
          action: "skill_invoked",
          skill: name,
          input: String(inputData).slice(0, 200),
          output: String(output).slice(0, 200),
        },
        eraan: [`skill:${name}@${manifest.version}`],
        eromheen: { manifestHash: manifest.manifestHash },
        erachter: `Invoke skill '${name}' by agent '${agentId}'`,
      });

      return {
        name,
        output,
        error: null,
        success: true,
        tibetToken: token,
        duration: (Date.now() - startTime) / 1000,
      };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      const token = this.provenance.record({
        agentId,
        erin: { action: "skill_error", skill: name, error },
        erachter: `Skill '${name}' failed: ${error.slice(0, 100)}`,
      });
      return { name, output: null, error, success: false, tibetToken: token, duration: (Date.now() - startTime) / 1000 };
    }
  }

  /** All registered skill manifests. */
  getSkills(): Map<string, SkillManifest> {
    return new Map(this.manifests);
  }

  /** Verify a skill's manifest hasn't been tampered with. */
  verifySkill(name: string): boolean {
    const manifest = this.manifests.get(name);
    if (!manifest) return false;
    return manifest.manifestHash === computeManifestHash(manifest);
  }

  get size(): number {
    return this.skills.size;
  }
}
