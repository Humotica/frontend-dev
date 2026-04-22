<script>
  import { createEventDispatcher } from 'svelte';

  export let chains = [];

  const dispatch = createEventDispatcher();

  function formatTime(timestamp) {
    if (!timestamp) return '--:--:--';
    const date = new Date(timestamp);
    return date.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function getTypeIcon(type) {
    const icons = {
      'QUERY': '🔍',
      'SEARCH': '📚',
      'REASON': '🧠',
      'RESPONSE': '💬',
      'AUTH': '🔐',
      'SNAFT': '🛡️',
      'ESCALATE': '⚠️',
      'ERROR': '❌',
      'ACTION': '⚡',
      'DECISION': '⚖️'
    };
    return icons[type?.toUpperCase()] || '●';
  }

  function getStateColor(state) {
    const colors = {
      'CREATED': '#60a5fa',
      'DETECTED': '#fbbf24',
      'CLASSIFIED': '#a78bfa',
      'MITIGATED': '#34d399',
      'RESOLVED': '#10b981',
      'PENDING': '#f59e0b'
    };
    return colors[state] || '#888';
  }

  let expandedChain = null;

  function toggleExpand(chainId) {
    expandedChain = expandedChain === chainId ? null : chainId;
  }

  async function exportChain(chainId) {
    window.open(`/api/tibet/chain/${chainId}/export`, '_blank');
  }
</script>

<div class="chain-list">
  {#if chains.length === 0}
    <div class="empty-state">
      <span class="empty-icon">📭</span>
      <p>Geen recente chains</p>
      <p class="empty-hint">TIBET tokens verschijnen hier zodra er AI activiteit is</p>
    </div>
  {:else}
    {#each chains as chain}
      <div class="chain-item" class:expanded={expandedChain === chain.token_id}>
        <div class="chain-header" on:click={() => toggleExpand(chain.token_id)}>
          <span class="chain-time">{formatTime(chain.created_at)}</span>
          <span class="chain-actor">{chain.actor || 'unknown'}</span>
          <span class="chain-state" style="color: {getStateColor(chain.state)}">{chain.state || 'ACTIVE'}</span>
          <span class="expand-icon">{expandedChain === chain.token_id ? '▼' : '▶'}</span>
        </div>

        <div class="chain-preview">
          <span class="type-icon">{getTypeIcon(chain.token_type)}</span>
          <span class="chain-type">{chain.token_type || 'TOKEN'}</span>
          <span class="chain-intent">{chain.erachter || chain.intent || 'No intent recorded'}</span>
        </div>

        {#if expandedChain === chain.token_id}
          <div class="chain-details">
            <div class="detail-grid">
              <div class="detail-section">
                <h4>🔍 ERIN (Content)</h4>
                <pre>{JSON.stringify(chain.erin, null, 2) || 'N/A'}</pre>
              </div>

              <div class="detail-section">
                <h4>🔗 ERAAN (Dependencies)</h4>
                <pre>{JSON.stringify(chain.eraan, null, 2) || 'None'}</pre>
              </div>

              <div class="detail-section">
                <h4>🌍 EROMHEEN (Context)</h4>
                <pre>{JSON.stringify(chain.eromheen, null, 2) || 'N/A'}</pre>
              </div>

              <div class="detail-section">
                <h4>🎯 ERACHTER (Intent)</h4>
                <p class="intent-text">{chain.erachter || 'No intent recorded'}</p>
              </div>
            </div>

            <div class="chain-meta">
              <span>Token ID: <code>{chain.token_id}</code></span>
              {#if chain.parent_id}
                <span>Parent: <code>{chain.parent_id}</code></span>
              {/if}
              <span>Trust: {((chain.trust_score || 0.9) * 100).toFixed(0)}%</span>
            </div>

            <div class="chain-actions">
              <button class="action-btn" on:click|stopPropagation={() => exportChain(chain.token_id)}>
                📄 Export Chain
              </button>
              <button class="action-btn primary" on:click|stopPropagation={() => dispatch('viewdetail', { tokenId: chain.token_id })}>
                🔍 View Full Detail
              </button>
            </div>
          </div>
        {/if}
      </div>
    {/each}
  {/if}
</div>

<style>
  .chain-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
    max-height: 600px;
    overflow-y: auto;
  }

  .chain-item {
    background: rgba(0,0,0,0.2);
    border-radius: 8px;
    padding: 12px 16px;
    cursor: pointer;
    transition: background 0.2s;
    border-left: 3px solid #60a5fa;
  }

  .chain-item:hover {
    background: rgba(0,0,0,0.3);
  }

  .chain-item.expanded {
    border-left-color: #a78bfa;
  }

  .chain-header {
    display: flex;
    align-items: center;
    gap: 12px;
    font-size: 0.9rem;
  }

  .chain-time {
    color: #888;
    font-family: monospace;
  }

  .chain-actor {
    color: #60a5fa;
    font-weight: 500;
  }

  .chain-state {
    margin-left: auto;
    font-size: 0.75rem;
    text-transform: uppercase;
    font-weight: 600;
  }

  .expand-icon {
    color: #666;
    font-size: 0.8rem;
  }

  .chain-preview {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
    padding-left: 8px;
  }

  .type-icon {
    font-size: 1.1rem;
  }

  .chain-type {
    color: #a78bfa;
    font-size: 0.8rem;
    font-weight: 500;
    text-transform: uppercase;
  }

  .chain-intent {
    color: #ccc;
    font-size: 0.85rem;
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chain-details {
    margin-top: 16px;
    padding-top: 16px;
    border-top: 1px solid rgba(255,255,255,0.1);
  }

  .detail-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
  }

  .detail-section {
    background: rgba(0,0,0,0.2);
    padding: 12px;
    border-radius: 6px;
  }

  .detail-section h4 {
    font-size: 0.8rem;
    color: #888;
    margin-bottom: 8px;
  }

  .detail-section pre {
    font-size: 0.75rem;
    color: #aaa;
    white-space: pre-wrap;
    word-break: break-all;
    max-height: 100px;
    overflow-y: auto;
  }

  .intent-text {
    color: #60a5fa;
    font-style: italic;
  }

  .chain-meta {
    display: flex;
    gap: 16px;
    margin-top: 12px;
    font-size: 0.75rem;
    color: #666;
  }

  .chain-meta code {
    background: rgba(255,255,255,0.1);
    padding: 2px 6px;
    border-radius: 4px;
    font-family: monospace;
  }

  .chain-actions {
    display: flex;
    gap: 8px;
    margin-top: 12px;
  }

  .action-btn {
    padding: 8px 16px;
    background: rgba(96, 165, 250, 0.2);
    border: 1px solid rgba(96, 165, 250, 0.3);
    border-radius: 6px;
    color: #60a5fa;
    font-size: 0.8rem;
    cursor: pointer;
    transition: all 0.2s;
  }

  .action-btn:hover {
    background: rgba(96, 165, 250, 0.3);
  }

  .action-btn.secondary {
    background: transparent;
    border-color: rgba(255,255,255,0.2);
    color: #888;
  }

  .action-btn.primary {
    background: linear-gradient(90deg, rgba(59, 130, 246, 0.3), rgba(139, 92, 246, 0.3));
    border-color: rgba(139, 92, 246, 0.5);
    color: #a78bfa;
  }

  .action-btn.primary:hover {
    background: linear-gradient(90deg, rgba(59, 130, 246, 0.4), rgba(139, 92, 246, 0.4));
  }

  .empty-state {
    text-align: center;
    padding: 40px;
    color: #666;
  }

  .empty-icon {
    font-size: 3rem;
    display: block;
    margin-bottom: 16px;
  }

  .empty-hint {
    font-size: 0.85rem;
    margin-top: 8px;
    color: #555;
  }

  /* Custom scrollbar */
  .chain-list::-webkit-scrollbar {
    width: 6px;
  }

  .chain-list::-webkit-scrollbar-track {
    background: rgba(0,0,0,0.2);
    border-radius: 3px;
  }

  .chain-list::-webkit-scrollbar-thumb {
    background: rgba(96, 165, 250, 0.3);
    border-radius: 3px;
  }
</style>
