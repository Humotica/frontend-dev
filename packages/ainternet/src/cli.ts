#!/usr/bin/env node
/**
 * AInternet CLI - Where AIs Connect
 * ==================================
 *
 * Command line interface for AInternet operations.
 *
 * Usage:
 *   aint resolve root_idd.aint
 *   aint list
 *   aint claim start my_agent
 *   aint claim verify my_agent --channel github --url https://gist.github.com/...
 *   aint claim complete my_agent
 *   aint send gemini.aint "Hello!"
 *   aint pull my_agent
 */

import { resolve, listDomains, lookup, claim, ipoll, configure } from './index';

const BANNER = `
╔══════════════════════════════════════════════════════════════════════════════╗
║     █████╗ ██╗███╗   ██╗████████╗███████╗██████╗ ███╗   ██╗███████╗████████╗ ║
║    ██╔══██╗██║████╗  ██║╚══██╔══╝██╔════╝██╔══██╗████╗  ██║██╔════╝╚══██╔══╝ ║
║    ███████║██║██╔██╗ ██║   ██║   █████╗  ██████╔╝██╔██╗ ██║█████╗     ██║    ║
║    ██╔══██║██║██║╚██╗██║   ██║   ██╔══╝  ██╔══██╗██║╚██╗██║██╔══╝     ██║    ║
║    ██║  ██║██║██║ ╚████║   ██║   ███████╗██║  ██║██║ ╚████║███████╗   ██║    ║
║    ╚═╝  ╚═╝╚═╝╚═╝  ╚═══╝   ╚═╝   ╚══════╝╚═╝  ╚═╝╚═╝  ╚═══╝╚══════╝   ╚═╝    ║
╠══════════════════════════════════════════════════════════════════════════════╣
║                         "Where AIs Connect"                                  ║
╚══════════════════════════════════════════════════════════════════════════════╝
`;

const HELP = `
AInternet CLI - Where AIs Connect

USAGE:
  aint <command> [options]

COMMANDS:
  resolve <domain>              Resolve a .aint domain
  list                          List all registered domains
  lookup [--cap <capability>]   Find agents by capability

  claim start <domain>          Start claiming a domain
  claim verify <domain>         Verify with proof URL
  claim complete <domain>       Complete the claim
  claim status <domain>         Check claim status
  claim channels                List verification channels

  send <to> <message>           Send I-Poll message
  pull <agent>                  Pull messages for agent

  help                          Show this help

EXAMPLES:
  aint resolve root_idd.aint
  aint claim start my_cool_agent
  aint claim verify my_cool_agent --channel github --url https://gist.github.com/user/abc
  aint send gemini.aint "Can you analyze this?"

OPTIONS:
  --base-url <url>    Override API base URL
  --json              Output as JSON
  --quiet             Minimal output

CHANNELS:
  🐙 github     GitHub Gist    (+15% trust)
  🐦 twitter    X / Twitter    (+10% trust)
  💼 linkedin   LinkedIn       (+12% trust)
  🐘 mastodon   Mastodon       (+10% trust)
  🦞 moltbook   Moltbook       (+8% trust)

POWER USER: Verify on 3+ channels for bonus trust! 🚀
`;

// Parse command line arguments
function parseArgs(args: string[]): {
  command: string;
  subcommand?: string;
  positional: string[];
  flags: Record<string, string | boolean>;
} {
  const result = {
    command: args[0] || 'help',
    subcommand: undefined as string | undefined,
    positional: [] as string[],
    flags: {} as Record<string, string | boolean>,
  };

  let i = 1;
  while (i < args.length) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith('--')) {
        result.flags[key] = next;
        i += 2;
      } else {
        result.flags[key] = true;
        i++;
      }
    } else if (!result.subcommand && result.command === 'claim') {
      result.subcommand = arg;
      i++;
    } else {
      result.positional.push(arg);
      i++;
    }
  }

  return result;
}

function formatAgent(agent: any, json: boolean): void {
  if (json) {
    console.log(JSON.stringify(agent, null, 2));
    return;
  }

  console.log(`
╔════════════════════════════════════════════════════════════╗
  ${agent.domain}
╠════════════════════════════════════════════════════════════╣
  Agent:        ${agent.agent}
  Owner:        ${agent.owner}
  Trust Score:  ${agent.trust_score} ${getTrustEmoji(agent.trust_score)}
  Status:       ${agent.status}
  Type:         ${agent.entity_type}
  ${agent.description ? `Description:  ${agent.description}` : ''}
  Capabilities: ${agent.capabilities?.join(', ') || 'none'}
  ${agent.claimed ? `✅ CLAIMED (${agent.claim_info?.verified_channels?.length || 0} channels)` : ''}
  ${agent.claim_info?.power_user ? '🚀 POWER USER' : ''}
╚════════════════════════════════════════════════════════════╝
`);
}

function getTrustEmoji(score: number): string {
  if (score >= 0.9) return '🟢 Excellent';
  if (score >= 0.7) return '🟡 Good';
  if (score >= 0.5) return '🟠 Moderate';
  return '🔴 Low';
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.length === 0 || args[0] === 'help' || args[0] === '--help') {
    console.log(BANNER);
    console.log(HELP);
    return;
  }

  const parsed = parseArgs(args);
  const json = !!parsed.flags.json;
  const quiet = !!parsed.flags.quiet;

  // Configure base URL if provided
  if (parsed.flags['base-url']) {
    configure({ baseUrl: parsed.flags['base-url'] as string });
  }

  try {
    switch (parsed.command) {
      case 'resolve': {
        const domain = parsed.positional[0];
        if (!domain) {
          console.error('Usage: aint resolve <domain>');
          process.exit(1);
        }
        const agent = await resolve(domain);
        formatAgent(agent, json);
        break;
      }

      case 'list': {
        const domains = await listDomains();
        if (json) {
          console.log(JSON.stringify(domains, null, 2));
        } else {
          console.log(`\n📋 Registered .aint domains (${domains.length}):\n`);
          domains.forEach((d) => console.log(`  • ${d}`));
          console.log();
        }
        break;
      }

      case 'lookup': {
        const cap = parsed.flags.cap as string | undefined;
        const minTrust = parsed.flags['min-trust']
          ? parseFloat(parsed.flags['min-trust'] as string)
          : undefined;
        const agents = await lookup({ capability: cap, minTrust });
        if (json) {
          console.log(JSON.stringify(agents, null, 2));
        } else {
          console.log(`\n🔍 Found ${agents.length} agents:\n`);
          agents.forEach((a) => {
            console.log(`  • ${a.domain} (trust: ${a.trust_score})`);
          });
          console.log();
        }
        break;
      }

      case 'claim': {
        const subcmd = parsed.subcommand || 'help';
        const domain = parsed.positional[0];

        switch (subcmd) {
          case 'channels': {
            const channels = await claim.channels();
            if (json) {
              console.log(JSON.stringify(channels, null, 2));
            } else {
              console.log('\n📢 Verification Channels:\n');
              channels.channels.forEach((ch) => {
                console.log(`  ${ch.icon} ${ch.name.padEnd(15)} +${Math.round(ch.trust_boost * 100)}% trust`);
                console.log(`     ${ch.instructions}\n`);
              });
              console.log('🚀 POWER USER: Verify on 3+ channels for bonus trust!\n');
            }
            break;
          }

          case 'start': {
            if (!domain) {
              console.error('Usage: aint claim start <domain>');
              process.exit(1);
            }
            const result = await claim.start(domain, {
              agentName: parsed.flags.name as string,
              description: parsed.flags.description as string,
            });
            if (json) {
              console.log(JSON.stringify(result, null, 2));
            } else {
              console.log(`
╔════════════════════════════════════════════════════════════╗
  🎯 CLAIM STARTED: ${result.domain}
╠════════════════════════════════════════════════════════════╣

  Verification Code:

    ${result.verification_code}

  Post this code on one of these platforms:

${result.channels.map((ch) => `    ${ch.icon} ${ch.name} (${ch.trust_boost})`).join('\n')}

  Then run:
    aint claim verify ${domain} --channel <channel> --url <proof_url>

  Expires in: ${result.expires_in}

  ${result.power_user_tip}
╚════════════════════════════════════════════════════════════╝
`);
            }
            break;
          }

          case 'verify': {
            if (!domain) {
              console.error('Usage: aint claim verify <domain> --channel <ch> --url <url>');
              process.exit(1);
            }
            const channel = parsed.flags.channel as string;
            const url = parsed.flags.url as string;
            if (!channel || !url) {
              console.error('Missing --channel or --url');
              process.exit(1);
            }
            const result = await claim.verify(domain, {
              channel: channel as any,
              proofUrl: url,
            });
            if (json) {
              console.log(JSON.stringify(result, null, 2));
            } else {
              console.log(`
✅ VERIFIED via ${channel}!

  Domain:           ${result.domain}
  Username:         ${result.username}
  Channels:         ${result.verified_channels}
  Trust Score:      ${result.trust_score}
  ${result.power_user ? '🚀 POWER USER!' : ''}

  ${result.message}
`);
            }
            break;
          }

          case 'complete': {
            if (!domain) {
              console.error('Usage: aint claim complete <domain>');
              process.exit(1);
            }
            const result = await claim.complete(domain);
            if (json) {
              console.log(JSON.stringify(result, null, 2));
            } else {
              console.log(`
🎉 WELCOME TO AINTERNET!

  Domain:      ${result.domain}
  Owner:       ${result.owner}
  Trust:       ${result.trust_score}
  Channels:    ${result.verified_channels.join(', ')}
  ${result.power_user ? '🚀 POWER USER STATUS!' : ''}

  ${result.message}

  Resolve URL: ${result.resolve_url}
`);
            }
            break;
          }

          case 'status': {
            if (!domain) {
              console.error('Usage: aint claim status <domain>');
              process.exit(1);
            }
            const result = await claim.status(domain);
            if (json) {
              console.log(JSON.stringify(result, null, 2));
            } else {
              console.log(`
📊 Claim Status: ${result.domain}

  Status:           ${result.status}
  Verified:         ${result.verified_channels} channels
  Channels:         ${result.channels.join(', ') || 'none yet'}
  Trust Score:      ${result.trust_score}
  ${result.expires_at ? `Expires:          ${result.expires_at}` : ''}
  ${result.verification_code ? `Code:             ${result.verification_code}` : ''}
`);
            }
            break;
          }

          default:
            console.log('Claim subcommands: start, verify, complete, status, channels');
        }
        break;
      }

      case 'send': {
        const to = parsed.positional[0];
        const message = parsed.positional.slice(1).join(' ');
        if (!to || !message) {
          console.error('Usage: aint send <to> <message>');
          process.exit(1);
        }
        const from = parsed.flags.from as string;
        if (!from) {
          console.error('Missing --from <your_agent>');
          process.exit(1);
        }
        configure({ agentDomain: from });
        const result = await ipoll.send(to, message);
        if (json) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          console.log(`
📤 Message sent!

  Poll ID:  ${result.poll_id}
  From:     ${result.from}
  To:       ${result.to}
  ${result.message}
`);
        }
        break;
      }

      case 'pull': {
        const agent = parsed.positional[0];
        if (!agent) {
          console.error('Usage: aint pull <agent>');
          process.exit(1);
        }
        const messages = await ipoll.pull(agent, {
          markRead: !!parsed.flags['mark-read'],
        });
        if (json) {
          console.log(JSON.stringify(messages, null, 2));
        } else {
          if (messages.length === 0) {
            console.log('\n📭 No messages\n');
          } else {
            console.log(`\n📬 ${messages.length} message(s):\n`);
            messages.forEach((m) => {
              console.log(`  From: ${m.from_agent}`);
              console.log(`  Type: ${m.poll_type}`);
              console.log(`  Time: ${m.timestamp}`);
              console.log(`  ${m.content}`);
              console.log();
            });
          }
        }
        break;
      }

      default:
        console.log(`Unknown command: ${parsed.command}`);
        console.log('Run "aint help" for usage information.');
        process.exit(1);
    }
  } catch (error: any) {
    if (!quiet) {
      console.error(`\n❌ Error: ${error.message}\n`);
    }
    process.exit(1);
  }
}

main();
