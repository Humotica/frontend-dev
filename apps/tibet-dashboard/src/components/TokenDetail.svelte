<script>
  import { createEventDispatcher } from 'svelte';

  export let tokenId = null;
  export let visible = false;

  const dispatch = createEventDispatcher();

  let loading = false;
  let error = null;
  let data = null;
  let activeTab = 'er_box';

  $: if (tokenId && visible) {
    loadTokenDetail();
  }

  async function loadTokenDetail() {
    if (!tokenId) return;

    loading = true;
    error = null;

    try {
      const res = await fetch(`/api/tibet/${tokenId}/detail`);
      if (!res.ok) {
        throw new Error(`Failed to load token: ${res.status}`);
      }
      data = await res.json();
    } catch (err) {
      error = err.message;
      data = null;
    } finally {
      loading = false;
    }
  }

  function close() {
    visible = false;
    dispatch('close');
  }

  function selectRelatedToken(relatedTokenId) {
    tokenId = relatedTokenId;
    loadTokenDetail();
  }

  function exportJSON() {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tibet-token-${tokenId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function copyToClipboard(text) {
    navigator.clipboard.writeText(text);
  }

  // ER Box colors - Formalized TIBET Enterprise Terminology
  const erColors = {
    erin: { bg: 'rgba(59, 130, 246, 0.15)', border: '#3b82f6', icon: '📥', label: 'ERIN', subtitle: 'Input / Raw Source' },
    eraan: { bg: 'rgba(168, 85, 247, 0.15)', border: '#a855f7', icon: '🤖', label: 'ERAAN', subtitle: 'Tools / IDD\'s Activated' },
    eromheen: { bg: 'rgba(34, 197, 94, 0.15)', border: '#22c55e', icon: '🌐', label: 'EROMHEEN', subtitle: 'Context / Metadata' },
    erachter: { bg: 'rgba(249, 115, 22, 0.15)', border: '#f97316', icon: '🎯', label: 'ERACHTER', subtitle: 'Intent-ID Classification' }
  };

  // Intent-ID Classifications (Enterprise Standard - HumoticaOS Official)
  // Risk levels: 🟢 Laag, 🟡 Medium, 🔴 Hoog, 💎 Master
  const intentCategories = {
    'INTENT_KNOWLEDGE_SYNC': { color: '#22c55e', icon: '📚', risk: '🟢', desc: 'Data ophalen/synchroniseren uit AETHER/Seedbank' },
    'INTENT_AUTH_VERIFY': { color: '#22c55e', icon: '🔐', risk: '🟢', desc: 'IDD identiteit of trust-level bevestigen' },
    'INTENT_SYSTEM_CONFIG': { color: '#fbbf24', icon: '⚙️', risk: '🟡', desc: 'Wijziging aan lokale setup of parameters' },
    'INTENT_CROSS_BORDER_REQ': { color: '#f97316', icon: '🌐', risk: '🟡', desc: 'Verzoek dat soevereine grens verlaat (Gemini/Cloud)' },
    'INTENT_DATA_EXFILTRATION': { color: '#ef4444', icon: '🚨', risk: '🔴', desc: 'Poging data buiten protocol te verplaatsen' },
    'INTENT_SNAFT_VIOLATION': { color: '#ef4444', icon: '🛡️', risk: '🔴', desc: 'Interactie botst met Semantic Firewall' },
    'INTENT_ANOMALY_PROBE': { color: '#ef4444', icon: '⚠️', risk: '🔴', desc: 'Ongebruikelijk scan-gedrag of API fuzzing' },
    'INTENT_HUMAN_OVERSIGHT': { color: '#a855f7', icon: '💎', risk: '💎', desc: 'Directe ingreep of audit van de Treasurer' },
    // Legacy mappings for backwards compatibility
    'DATA_QUERY': { color: '#22c55e', icon: '🔍', risk: '🟢', desc: 'Data query' },
    'API_REQUEST': { color: '#60a5fa', icon: '⚡', risk: '🟢', desc: 'API Request' },
    'SECURITY_VIOLATION': { color: '#ef4444', icon: '🛡️', risk: '🔴', desc: 'Security violation' },
    'UNKNOWN': { color: '#666', icon: '❓', risk: '⚪', desc: 'Unknown intent' }
  };

  // Derive Intent-ID from token data (Enterprise Classification)
  function deriveIntentId(token) {
    if (!data?.er_box?.erachter) return 'UNKNOWN';
    const reason = (data.er_box.erachter.reason || '').toLowerCase();
    const intent = (data.er_box.erin?.intent || '').toLowerCase();
    const tokenType = data.audit?.token_type?.toLowerCase() || '';

    // High risk first (🔴)
    if (reason.includes('violation') || reason.includes('blocked') || tokenType === 'security_violation') return 'INTENT_SNAFT_VIOLATION';
    if (reason.includes('exfil') || reason.includes('export') && reason.includes('bulk')) return 'INTENT_DATA_EXFILTRATION';
    if (reason.includes('scan') || reason.includes('probe') || reason.includes('fuzz')) return 'INTENT_ANOMALY_PROBE';

    // Medium risk (🟡)
    if (reason.includes('config') || reason.includes('setting') || reason.includes('parameter')) return 'INTENT_SYSTEM_CONFIG';
    if (reason.includes('gemini') || reason.includes('cloud') || reason.includes('external')) return 'INTENT_CROSS_BORDER_REQ';

    // Low risk (🟢)
    if (reason.includes('auth') || reason.includes('login') || reason.includes('jwt') || reason.includes('verify')) return 'INTENT_AUTH_VERIFY';
    if (reason.includes('sync') || reason.includes('fetch') || reason.includes('aether') || reason.includes('seedbank')) return 'INTENT_KNOWLEDGE_SYNC';

    // Master (💎)
    if (reason.includes('audit') || reason.includes('treasurer') || reason.includes('oversight')) return 'INTENT_HUMAN_OVERSIGHT';

    // Legacy fallback based on token type
    if (tokenType === 'api_request') return 'API_REQUEST';
    if (tokenType === 'security_violation') return 'SECURITY_VIOLATION';
    if (intent.includes('query') || intent.includes('get')) return 'DATA_QUERY';

    return 'INTENT_KNOWLEDGE_SYNC'; // Default to safest classification
  }

  $: currentIntentId = data ? deriveIntentId(data) : 'UNKNOWN';
</script>

{#if visible}
  <div class="overlay" on:click={close} on:keydown={(e) => e.key === 'Escape' && close()}>
    <div class="modal" on:click|stopPropagation>
      <header class="modal-header">
        <div class="header-left">
          <h2>Token Detail</h2>
          {#if data}
            <span class="token-type badge-{data.audit.token_type}">
              {data.audit.token_type}
            </span>
            <span class="token-state state-{data.audit.state}">
              {data.audit.state}
            </span>
          {/if}
        </div>
        <div class="header-actions">
          <button class="btn-export" on:click={exportJSON} disabled={!data}>
            Export JSON
          </button>
          <button class="btn-close" on:click={close}>X</button>
        </div>
      </header>

      {#if loading}
        <div class="loading">
          <div class="spinner"></div>
          <p>Loading token detail...</p>
        </div>
      {:else if error}
        <div class="error">
          <p>Error: {error}</p>
          <button on:click={loadTokenDetail}>Retry</button>
        </div>
      {:else if data}
        <!-- Token ID bar -->
        <div class="token-id-bar">
          <code>{tokenId}</code>
          <button class="copy-btn" on:click={() => copyToClipboard(tokenId)} title="Copy token ID">
            Copy
          </button>
        </div>

        <!-- Tabs -->
        <nav class="tabs">
          <button class:active={activeTab === 'er_box'} on:click={() => activeTab = 'er_box'}>
            ER Box
          </button>
          <button class:active={activeTab === 'lineage'} on:click={() => activeTab = 'lineage'}>
            Lineage ({data.lineage.length})
          </button>
          <button class:active={activeTab === 'related'} on:click={() => activeTab = 'related'}>
            Related ({data.audit.related_count.same_ip + data.audit.related_count.same_actor + data.audit.related_count.same_session})
          </button>
          <button class:active={activeTab === 'audit'} on:click={() => activeTab = 'audit'}>
            Audit
          </button>
        </nav>

        <!-- Tab Content -->
        <div class="tab-content">
          {#if activeTab === 'er_box'}
            <!-- TIBET Framework Header -->
            <div class="tibet-header">
              <div class="tibet-acronym">
                <span class="letter">T</span><span class="meaning">ime</span>
                <span class="letter">I</span><span class="meaning">ntent</span>
                <span class="letter">B</span><span class="meaning">ased</span>
                <span class="letter">E</span><span class="meaning">vent</span>
                <span class="letter">T</span><span class="meaning">oken</span>
              </div>
              <div class="intent-id-badge" style="background: {intentCategories[currentIntentId]?.color || '#666'}20; border-color: {intentCategories[currentIntentId]?.color || '#666'}">
                <span class="intent-risk">{intentCategories[currentIntentId]?.risk || '⚪'}</span>
                <div class="intent-details">
                  <div class="intent-top-row">
                    <span class="intent-icon">{intentCategories[currentIntentId]?.icon || '❓'}</span>
                    <span class="intent-value">{currentIntentId}</span>
                  </div>
                  <span class="intent-desc">{intentCategories[currentIntentId]?.desc || 'Unknown'}</span>
                </div>
              </div>
            </div>

            <!-- ER BOX - 4 Quadrants (Enterprise View) -->
            <div class="er-box-grid">
              {#each Object.entries(data.er_box) as [key, section]}
                <div class="er-quadrant" style="background: {erColors[key].bg}; border-color: {erColors[key].border}">
                  <div class="er-header">
                    <span class="er-icon">{erColors[key].icon}</span>
                    <div class="er-titles">
                      <h3>{erColors[key].label}</h3>
                      <span class="er-subtitle">{erColors[key].subtitle}</span>
                    </div>
                  </div>
                  <div class="er-content">
                    {#if key === 'erin'}
                      <!-- ERIN: Input / Raw Source Query -->
                      <div class="er-field">
                        <span class="label">Raw Query:</span>
                        <span class="value">{section.intent || '-'}</span>
                      </div>
                      {#if section.content}
                        <div class="er-field">
                          <span class="label">Content:</span>
                          <span class="value">{section.content}</span>
                        </div>
                      {/if}
                      {#if section.action}
                        <div class="er-field">
                          <span class="label">Action:</span>
                          <span class="value code-block">{section.action}</span>
                        </div>
                      {/if}
                      {#if section.payload_summary}
                        <div class="er-field vertical">
                          <span class="label">Payload:</span>
                          <pre class="payload">{section.payload_summary.substring(0, 200)}...</pre>
                        </div>
                      {/if}
                    {:else if key === 'eraan'}
                      <!-- ERAAN: Tools/IDD's Activated (7b/70b/Savant) -->
                      <div class="er-field">
                        <span class="label">Parent Token:</span>
                        <span class="value mono">{section.parent_token || 'Genesis (Root)'}</span>
                      </div>
                      {#if section.dependencies?.length > 0}
                        <div class="er-field">
                          <span class="label">Models Used:</span>
                          <span class="value">{section.dependencies.join(', ')}</span>
                        </div>
                      {/if}
                      {#if section.related_entities?.length > 0}
                        <div class="er-field">
                          <span class="label">IDD's:</span>
                          <span class="value">{section.related_entities.join(', ')}</span>
                        </div>
                      {/if}
                      {#if section.references?.length > 0}
                        <div class="er-field">
                          <span class="label">Chain Refs:</span>
                          <span class="value">{section.references.length} linked tokens</span>
                        </div>
                      {/if}
                      {#if section.superseded_by}
                        <div class="er-field">
                          <span class="label">Superseded:</span>
                          <span class="value mono warn">{section.superseded_by}</span>
                        </div>
                      {/if}
                    {:else if key === 'eromheen'}
                      <!-- EROMHEEN: Context / Metadata -->
                      <div class="er-field">
                        <span class="label">State:</span>
                        <span class="value state-{section.state}">{section.state}</span>
                      </div>
                      {#if section.environment?.ip}
                        <div class="er-field">
                          <span class="label">IP Address:</span>
                          <span class="value mono">{section.environment.ip}</span>
                        </div>
                      {/if}
                      {#if section.environment?.who}
                        <div class="er-field">
                          <span class="label">Actor:</span>
                          <span class="value">{section.environment.who}</span>
                        </div>
                      {/if}
                      {#if section.environment?.user_agent}
                        <div class="er-field vertical">
                          <span class="label">Device:</span>
                          <span class="value small">{section.environment.user_agent?.substring(0, 80) || '-'}</span>
                        </div>
                      {/if}
                      {#if section.balans}
                        <div class="er-field">
                          <span class="label">Urgency:</span>
                          <span class="value">{section.balans.urgency || 'Normal'}</span>
                        </div>
                      {/if}
                    {:else if key === 'erachter'}
                      <!-- ERACHTER: Intent-ID Classification -->
                      <div class="intent-classification">
                        <span class="intent-badge" style="background: {intentCategories[currentIntentId]?.color || '#666'}30">
                          {intentCategories[currentIntentId]?.icon || '❓'} {currentIntentId}
                        </span>
                      </div>
                      <div class="er-field">
                        <span class="label">Reason:</span>
                        <span class="value">{section.reason || '-'}</span>
                      </div>
                      {#if section.purpose}
                        <div class="er-field">
                          <span class="label">Purpose:</span>
                          <span class="value">{section.purpose}</span>
                        </div>
                      {/if}
                      <div class="er-field">
                        <span class="label">Trust Score:</span>
                        <span class="value trust-score">{((section.trust_score || 0) * 100).toFixed(0)}%</span>
                      </div>
                      {#if section.fir_a_genesis}
                        <div class="er-field">
                          <span class="label">FIR/A Actor:</span>
                          <span class="value mono">{section.fir_a_genesis}</span>
                        </div>
                      {/if}
                    {/if}
                  </div>
                </div>
              {/each}
            </div>

          {:else if activeTab === 'lineage'}
            <!-- LINEAGE - Stamboom (Provenance Chain) -->
            <div class="lineage-container">
              <div class="lineage-header">
                <div>
                  <h3>Token Lineage (Stamboom)</h3>
                  <p class="lineage-info">Chain of {data.lineage.length} generation(s) from genesis to current</p>
                </div>
                <div class="lineage-intent-trace">
                  <span class="trace-label">Intent Flow:</span>
                  <span class="trace-badge" style="background: {intentCategories[currentIntentId]?.color || '#666'}30">
                    {intentCategories[currentIntentId]?.icon || '❓'} {currentIntentId}
                  </span>
                </div>
              </div>

              <div class="lineage-chain">
                {#each data.lineage as token, index}
                  <div class="lineage-node" class:is-current={token.is_current}>
                    <div class="node-marker">
                      {#if index === 0}
                        <span class="genesis-icon">G</span>
                      {:else if token.is_current}
                        <span class="current-icon">*</span>
                      {:else}
                        <span class="gen-number">{token.generation}</span>
                      {/if}
                    </div>
                    <div class="node-content">
                      <div class="node-header">
                        <span class="node-type badge-{token.token_type}">{token.token_type}</span>
                        <span class="node-state state-{token.state}">{token.state}</span>
                        {#if token.is_current}
                          <span class="node-current-badge">CURRENT</span>
                        {/if}
                      </div>
                      <code class="node-id">{token.token_id.substring(0, 16)}...</code>
                      <p class="node-intent">{token.intent || 'No intent'}</p>
                      <div class="node-footer">
                        <span class="node-time">{new Date(token.created_at).toLocaleString('nl-NL')}</span>
                        <span class="node-gen">Gen {token.generation}</span>
                      </div>
                    </div>
                    {#if index < data.lineage.length - 1}
                      <div class="chain-connector">
                        <span class="connector-arrow">▼</span>
                      </div>
                    {/if}
                  </div>
                {/each}
              </div>

              <div class="lineage-summary">
                <div class="summary-item">
                  <span class="summary-label">Genesis</span>
                  <code>{data.lineage[0]?.token_id?.substring(0, 12) || '-'}...</code>
                </div>
                <div class="summary-arrow">→</div>
                <div class="summary-item">
                  <span class="summary-label">Current</span>
                  <code>{tokenId?.substring(0, 12)}...</code>
                </div>
                <div class="summary-item">
                  <span class="summary-label">Depth</span>
                  <span class="summary-value">{data.lineage.length}</span>
                </div>
              </div>
            </div>

          {:else if activeTab === 'related'}
            <!-- RELATED - Forensic correlation -->
            <div class="related-container">
              <h3>Related Tokens (Forensics)</h3>

              <!-- Same IP -->
              <div class="related-section">
                <h4>Same IP ({data.related.same_ip.length})</h4>
                {#if data.related.same_ip.length === 0}
                  <p class="no-data">No other tokens from this IP</p>
                {:else}
                  <div class="related-list">
                    {#each data.related.same_ip as token}
                      <button class="related-item" on:click={() => selectRelatedToken(token.token_id)}>
                        <span class="related-type badge-{token.token_type}">{token.token_type}</span>
                        <span class="related-id">{token.token_id.substring(0, 12)}...</span>
                        <span class="related-intent">{token.intent || '-'}</span>
                        <span class="related-state state-{token.state}">{token.state}</span>
                      </button>
                    {/each}
                  </div>
                {/if}
              </div>

              <!-- Same Actor -->
              <div class="related-section">
                <h4>Same Actor ({data.related.same_actor.length})</h4>
                {#if data.related.same_actor.length === 0}
                  <p class="no-data">No other tokens from this actor</p>
                {:else}
                  <div class="related-list">
                    {#each data.related.same_actor as token}
                      <button class="related-item" on:click={() => selectRelatedToken(token.token_id)}>
                        <span class="related-type badge-{token.token_type}">{token.token_type}</span>
                        <span class="related-id">{token.token_id.substring(0, 12)}...</span>
                        <span class="related-intent">{token.intent || '-'}</span>
                        <span class="related-state state-{token.state}">{token.state}</span>
                      </button>
                    {/each}
                  </div>
                {/if}
              </div>

              <!-- Same Session -->
              <div class="related-section">
                <h4>Same Session ({data.related.same_session.length})</h4>
                {#if data.related.same_session.length === 0}
                  <p class="no-data">No other tokens from this session</p>
                {:else}
                  <div class="related-list">
                    {#each data.related.same_session as token}
                      <button class="related-item" on:click={() => selectRelatedToken(token.token_id)}>
                        <span class="related-type badge-{token.token_type}">{token.token_type}</span>
                        <span class="related-id">{token.token_id.substring(0, 12)}...</span>
                        <span class="related-intent">{token.intent || '-'}</span>
                        <span class="related-state state-{token.state}">{token.state}</span>
                      </button>
                    {/each}
                  </div>
                {/if}
              </div>
            </div>

          {:else if activeTab === 'audit'}
            <!-- AUDIT - Full forensic summary -->
            <div class="audit-container">
              <h3>Audit Summary</h3>

              <div class="audit-grid">
                <div class="audit-field">
                  <span class="label">Token ID</span>
                  <code class="value">{data.audit.token_id}</code>
                </div>
                <div class="audit-field">
                  <span class="label">Type</span>
                  <span class="value badge-{data.audit.token_type}">{data.audit.token_type}</span>
                </div>
                <div class="audit-field">
                  <span class="label">State</span>
                  <span class="value state-{data.audit.state}">{data.audit.state}</span>
                </div>
                <div class="audit-field">
                  <span class="label">Generation</span>
                  <span class="value">{data.audit.generation}</span>
                </div>
                <div class="audit-field">
                  <span class="label">Active</span>
                  <span class="value">{data.audit.is_active ? 'Yes' : 'No'}</span>
                </div>
                <div class="audit-field">
                  <span class="label">Chain Length</span>
                  <span class="value">{data.audit.chain_length}</span>
                </div>
                <div class="audit-field">
                  <span class="label">Created</span>
                  <span class="value">{new Date(data.audit.created_at).toLocaleString('nl-NL')}</span>
                </div>
                <div class="audit-field">
                  <span class="label">Expires</span>
                  <span class="value">{data.audit.expires_at ? new Date(data.audit.expires_at).toLocaleString('nl-NL') : 'Never'}</span>
                </div>
              </div>

              <div class="compact-string">
                <h4>Compact String (Verifiable)</h4>
                <code>{data.audit.compact_string}</code>
                <button class="copy-btn" on:click={() => copyToClipboard(data.audit.compact_string)}>
                  Copy
                </button>
              </div>

              <div class="related-counts">
                <h4>Related Token Counts</h4>
                <div class="count-grid">
                  <div class="count-item">
                    <span class="count-value">{data.audit.related_count.same_ip}</span>
                    <span class="count-label">Same IP</span>
                  </div>
                  <div class="count-item">
                    <span class="count-value">{data.audit.related_count.same_actor}</span>
                    <span class="count-label">Same Actor</span>
                  </div>
                  <div class="count-item">
                    <span class="count-value">{data.audit.related_count.same_session}</span>
                    <span class="count-label">Same Session</span>
                  </div>
                </div>
              </div>
            </div>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .overlay {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: rgba(0, 0, 0, 0.8);
    display: flex;
    justify-content: center;
    align-items: center;
    z-index: 1000;
    padding: 20px;
  }

  .modal {
    background: #1a1a2e;
    border-radius: 16px;
    width: 100%;
    max-width: 900px;
    max-height: 90vh;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    border: 1px solid rgba(255, 255, 255, 0.1);
  }

  .modal-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 16px 20px;
    background: rgba(255, 255, 255, 0.05);
    border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  }

  .header-left {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .header-left h2 {
    margin: 0;
    font-size: 1.2rem;
  }

  .header-actions {
    display: flex;
    gap: 10px;
  }

  .btn-export {
    padding: 8px 16px;
    background: linear-gradient(90deg, #3b82f6, #8b5cf6);
    border: none;
    border-radius: 6px;
    color: white;
    cursor: pointer;
    font-size: 0.85rem;
  }

  .btn-export:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .btn-close {
    padding: 8px 12px;
    background: rgba(255, 255, 255, 0.1);
    border: none;
    border-radius: 6px;
    color: #888;
    cursor: pointer;
    font-size: 1rem;
  }

  .btn-close:hover {
    background: rgba(255, 255, 255, 0.2);
    color: #fff;
  }

  .token-id-bar {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 20px;
    background: rgba(0, 0, 0, 0.3);
    border-bottom: 1px solid rgba(255, 255, 255, 0.05);
  }

  .token-id-bar code {
    flex: 1;
    font-family: 'Monaco', 'Consolas', monospace;
    font-size: 0.85rem;
    color: #60a5fa;
    word-break: break-all;
  }

  .copy-btn {
    padding: 4px 10px;
    background: rgba(255, 255, 255, 0.1);
    border: none;
    border-radius: 4px;
    color: #888;
    cursor: pointer;
    font-size: 0.75rem;
  }

  .copy-btn:hover {
    background: rgba(255, 255, 255, 0.2);
    color: #fff;
  }

  .tabs {
    display: flex;
    gap: 4px;
    padding: 12px 20px;
    background: rgba(0, 0, 0, 0.2);
    border-bottom: 1px solid rgba(255, 255, 255, 0.05);
  }

  .tabs button {
    padding: 8px 16px;
    background: transparent;
    border: none;
    border-radius: 6px;
    color: #888;
    cursor: pointer;
    font-size: 0.85rem;
    transition: all 0.2s;
  }

  .tabs button:hover {
    background: rgba(255, 255, 255, 0.1);
    color: #e4e4e4;
  }

  .tabs button.active {
    background: rgba(96, 165, 250, 0.2);
    color: #60a5fa;
  }

  .tab-content {
    flex: 1;
    overflow-y: auto;
    padding: 20px;
  }

  /* ER Box Grid */
  .er-box-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
  }

  .er-quadrant {
    border-radius: 12px;
    padding: 16px;
    border: 2px solid;
  }

  .er-header {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }

  .er-icon {
    font-size: 1.2rem;
  }

  .er-header h3 {
    margin: 0;
    font-size: 0.95rem;
    font-weight: 600;
  }

  /* TIBET Framework Header */
  .tibet-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 20px;
    padding: 16px;
    background: rgba(0, 0, 0, 0.3);
    border-radius: 12px;
    border: 1px solid rgba(255, 255, 255, 0.1);
  }

  .tibet-acronym {
    display: flex;
    align-items: baseline;
    gap: 2px;
    font-size: 1.1rem;
  }

  .tibet-acronym .letter {
    font-weight: 700;
    color: #60a5fa;
    font-size: 1.3rem;
  }

  .tibet-acronym .meaning {
    color: #888;
    font-size: 0.85rem;
    margin-right: 8px;
  }

  .intent-id-badge {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 16px;
    border-radius: 8px;
    border: 2px solid;
  }

  .intent-icon {
    font-size: 1.2rem;
  }

  .intent-label {
    font-size: 0.75rem;
    color: #888;
    text-transform: uppercase;
  }

  .intent-risk {
    font-size: 1.5rem;
    margin-right: 8px;
  }

  .intent-details {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .intent-top-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .intent-value {
    font-weight: 700;
    font-size: 0.85rem;
    color: #fff;
    font-family: monospace;
  }

  .intent-desc {
    font-size: 0.7rem;
    color: #888;
    max-width: 250px;
  }

  .intent-classification {
    margin-bottom: 12px;
  }

  .intent-badge {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 8px 16px;
    border-radius: 6px;
    font-weight: 600;
    font-size: 0.9rem;
  }

  .er-titles {
    display: flex;
    flex-direction: column;
  }

  .er-subtitle {
    font-size: 0.7rem;
    color: #666;
    font-weight: 400;
  }

  .er-content {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .er-field {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    font-size: 0.85rem;
  }

  .er-field .label {
    color: #888;
    min-width: 80px;
  }

  .er-field .value {
    color: #e4e4e4;
    text-align: right;
    word-break: break-word;
  }

  .er-field .value.mono {
    font-family: monospace;
    font-size: 0.8rem;
  }

  .trust-score {
    color: #22c55e !important;
    font-weight: 600;
  }

  .er-field.vertical {
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }

  .er-field .value.code-block {
    font-family: monospace;
    background: rgba(0, 0, 0, 0.3);
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 0.8rem;
  }

  .er-field .value.warn {
    color: #fbbf24 !important;
  }

  .er-field .value.small {
    font-size: 0.75rem;
    color: #888;
  }

  .payload {
    font-family: monospace;
    font-size: 0.7rem;
    background: rgba(0, 0, 0, 0.3);
    padding: 8px;
    border-radius: 4px;
    overflow-x: auto;
    max-width: 100%;
    white-space: pre-wrap;
    word-break: break-all;
    color: #888;
  }

  /* Lineage */
  .lineage-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-bottom: 20px;
  }

  .lineage-container h3 {
    margin: 0 0 8px 0;
  }

  .lineage-info {
    color: #666;
    font-size: 0.85rem;
  }

  .lineage-intent-trace {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .trace-label {
    font-size: 0.75rem;
    color: #888;
    text-transform: uppercase;
  }

  .trace-badge {
    padding: 6px 12px;
    border-radius: 6px;
    font-weight: 600;
    font-size: 0.85rem;
  }

  .node-current-badge {
    background: rgba(96, 165, 250, 0.3);
    color: #60a5fa;
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 0.65rem;
    font-weight: 600;
  }

  .node-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 4px;
  }

  .node-gen {
    font-size: 0.7rem;
    color: #666;
    background: rgba(255, 255, 255, 0.1);
    padding: 2px 6px;
    border-radius: 4px;
  }

  .connector-arrow {
    color: #60a5fa;
    font-size: 0.8rem;
  }

  .lineage-summary {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 16px;
    margin-top: 24px;
    padding: 16px;
    background: rgba(0, 0, 0, 0.3);
    border-radius: 8px;
  }

  .summary-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
  }

  .summary-label {
    font-size: 0.7rem;
    color: #666;
    text-transform: uppercase;
  }

  .summary-item code {
    font-family: monospace;
    font-size: 0.8rem;
    color: #60a5fa;
  }

  .summary-value {
    font-size: 1.2rem;
    font-weight: 700;
    color: #60a5fa;
  }

  .summary-arrow {
    font-size: 1.5rem;
    color: #60a5fa;
  }

  .lineage-chain {
    display: flex;
    flex-direction: column;
    gap: 0;
  }

  .lineage-node {
    display: flex;
    gap: 16px;
    position: relative;
    padding-bottom: 16px;
  }

  .lineage-node.is-current {
    background: rgba(96, 165, 250, 0.1);
    border-radius: 8px;
    padding: 12px;
    margin: -8px;
    margin-bottom: 8px;
  }

  .node-marker {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.1);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    font-weight: 600;
    font-size: 0.9rem;
  }

  .genesis-icon {
    color: #22c55e;
  }

  .current-icon {
    color: #60a5fa;
    font-size: 1.2rem;
  }

  .gen-number {
    color: #888;
  }

  .node-content {
    flex: 1;
  }

  .node-header {
    display: flex;
    gap: 8px;
    margin-bottom: 4px;
  }

  .node-id {
    font-size: 0.8rem;
    color: #60a5fa;
    display: block;
    margin-bottom: 4px;
  }

  .node-intent {
    font-size: 0.85rem;
    color: #e4e4e4;
    margin: 0 0 4px 0;
  }

  .node-time {
    font-size: 0.75rem;
    color: #666;
  }

  .chain-connector {
    position: absolute;
    left: 19px;
    top: 48px;
    bottom: 0;
    width: 2px;
    background: rgba(255, 255, 255, 0.2);
  }

  /* Related */
  .related-container h3 {
    margin: 0 0 16px 0;
  }

  .related-section {
    margin-bottom: 24px;
  }

  .related-section h4 {
    font-size: 0.9rem;
    color: #888;
    margin: 0 0 12px 0;
    font-weight: 500;
  }

  .no-data {
    color: #666;
    font-size: 0.85rem;
    font-style: italic;
  }

  .related-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .related-item {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 8px;
    cursor: pointer;
    transition: all 0.2s;
    text-align: left;
    color: inherit;
    width: 100%;
  }

  .related-item:hover {
    background: rgba(255, 255, 255, 0.1);
    border-color: rgba(96, 165, 250, 0.3);
  }

  .related-type {
    font-size: 0.7rem;
    padding: 2px 6px;
    border-radius: 4px;
  }

  .related-id {
    font-family: monospace;
    font-size: 0.8rem;
    color: #60a5fa;
    min-width: 100px;
  }

  .related-intent {
    flex: 1;
    font-size: 0.85rem;
    color: #e4e4e4;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .related-state {
    font-size: 0.7rem;
    padding: 2px 6px;
    border-radius: 4px;
  }

  /* Audit */
  .audit-container h3 {
    margin: 0 0 16px 0;
  }

  .audit-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 12px;
    margin-bottom: 24px;
  }

  .audit-field {
    background: rgba(255, 255, 255, 0.05);
    border-radius: 8px;
    padding: 12px;
  }

  .audit-field .label {
    display: block;
    font-size: 0.75rem;
    color: #666;
    margin-bottom: 4px;
    text-transform: uppercase;
  }

  .audit-field .value {
    font-size: 0.9rem;
    color: #e4e4e4;
    word-break: break-all;
  }

  .audit-field code {
    font-family: monospace;
    font-size: 0.8rem;
    color: #60a5fa;
  }

  .compact-string {
    background: rgba(0, 0, 0, 0.3);
    border-radius: 8px;
    padding: 16px;
    margin-bottom: 24px;
  }

  .compact-string h4 {
    margin: 0 0 12px 0;
    font-size: 0.9rem;
    color: #888;
  }

  .compact-string code {
    display: block;
    font-family: monospace;
    font-size: 0.75rem;
    color: #22c55e;
    word-break: break-all;
    margin-bottom: 12px;
    line-height: 1.4;
  }

  .related-counts h4 {
    margin: 0 0 12px 0;
    font-size: 0.9rem;
    color: #888;
  }

  .count-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 12px;
  }

  .count-item {
    background: rgba(255, 255, 255, 0.05);
    border-radius: 8px;
    padding: 16px;
    text-align: center;
  }

  .count-value {
    display: block;
    font-size: 1.5rem;
    font-weight: 700;
    color: #60a5fa;
  }

  .count-label {
    font-size: 0.75rem;
    color: #666;
    text-transform: uppercase;
  }

  /* Loading & Error */
  .loading, .error {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 60px 20px;
    gap: 16px;
  }

  .spinner {
    width: 40px;
    height: 40px;
    border: 3px solid rgba(255, 255, 255, 0.1);
    border-top-color: #60a5fa;
    border-radius: 50%;
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    to { transform: rotate(360deg); }
  }

  .error {
    color: #ef4444;
  }

  .error button {
    padding: 8px 16px;
    background: rgba(239, 68, 68, 0.2);
    border: 1px solid rgba(239, 68, 68, 0.3);
    border-radius: 6px;
    color: #ef4444;
    cursor: pointer;
  }

  /* Badges & States */
  .badge-ACTION, .badge-action { background: rgba(59, 130, 246, 0.2); color: #60a5fa; }
  .badge-THREAT, .badge-threat { background: rgba(239, 68, 68, 0.2); color: #ef4444; }
  .badge-DECISION, .badge-decision { background: rgba(168, 85, 247, 0.2); color: #a855f7; }
  .badge-MESSAGE, .badge-message { background: rgba(34, 197, 94, 0.2); color: #22c55e; }
  .badge-SESSION, .badge-session { background: rgba(249, 115, 22, 0.2); color: #f97316; }

  .token-type, .token-state {
    padding: 4px 10px;
    border-radius: 12px;
    font-size: 0.75rem;
    font-weight: 500;
  }

  .state-CREATED { background: rgba(96, 165, 250, 0.2); color: #60a5fa; }
  .state-DETECTED { background: rgba(249, 115, 22, 0.2); color: #f97316; }
  .state-CLASSIFIED { background: rgba(168, 85, 247, 0.2); color: #a855f7; }
  .state-MITIGATED { background: rgba(34, 197, 94, 0.2); color: #22c55e; }
  .state-RESOLVED { background: rgba(34, 197, 94, 0.3); color: #22c55e; }

  @media (max-width: 700px) {
    .er-box-grid {
      grid-template-columns: 1fr;
    }

    .audit-grid {
      grid-template-columns: 1fr;
    }

    .count-grid {
      grid-template-columns: 1fr;
    }

    .modal {
      max-height: 100vh;
      border-radius: 0;
    }
  }
</style>
