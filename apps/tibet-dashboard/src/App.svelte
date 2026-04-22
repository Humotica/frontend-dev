<script>
  import { onMount } from 'svelte';
  import StatsCards from './components/StatsCards.svelte';
  import ChainList from './components/ChainList.svelte';
  import ActorList from './components/ActorList.svelte';
  import ThreatMap from './components/ThreatMap.svelte';
  import TokenDetail from './components/TokenDetail.svelte';

  let stats = { tokens_today: 0, actors_active: 0, avg_trust: 0, anomalies: 0 };
  let chains = [];
  let actors = [];
  let threats = [];
  let loading = true;
  let lastUpdate = new Date();
  let autoRefresh = true;

  // Token Detail modal state
  let selectedTokenId = null;
  let showTokenDetail = false;

  function handleViewDetail(event) {
    selectedTokenId = event.detail.tokenId;
    showTokenDetail = true;
  }

  function handleCloseDetail() {
    showTokenDetail = false;
  }

  async function fetchData() {
    try {
      // Fetch dashboard summary (optimized endpoint)
      const summaryRes = await fetch('/api/tibet/dashboard/summary?hours=24');
      if (summaryRes.ok) {
        stats = await summaryRes.json();
      }

      // Fetch recent chains with full provenance
      const chainsRes = await fetch('/api/tibet/chains?limit=20&hours=24');
      if (chainsRes.ok) {
        chains = await chainsRes.json();
      }

      // Fetch actors with stats
      const actorsRes = await fetch('/api/tibet/actors?hours=24&limit=20');
      if (actorsRes.ok) {
        actors = await actorsRes.json();
      }

      // Fetch threat map data
      const threatsRes = await fetch('/api/tibet/threats/map?hours=168&limit=50');
      if (threatsRes.ok) {
        const data = await threatsRes.json();
        threats = data.threats || [];
      }

      lastUpdate = new Date();
      loading = false;
    } catch (err) {
      console.error('Failed to fetch TIBET data:', err);
      loading = false;
    }
  }

  onMount(() => {
    fetchData();

    // Auto-refresh every 5 seconds
    const interval = setInterval(() => {
      if (autoRefresh) fetchData();
    }, 5000);

    return () => clearInterval(interval);
  });

  function exportPDF() {
    window.open('/api/tibet/export/pdf', '_blank');
  }
</script>

<main>
  <header>
    <div class="logo">
      <span class="tibet-icon">🏔️</span>
      <h1>TIBET Dashboard</h1>
      <span class="subtitle">Transparency for AI</span>
    </div>
    <div class="header-actions">
      <span class="live-indicator" class:active={autoRefresh}>
        {autoRefresh ? '🔴 Live' : '⏸️ Paused'}
      </span>
      <label class="toggle">
        <input type="checkbox" bind:checked={autoRefresh} />
        Auto-refresh
      </label>
      <button class="export-btn" on:click={exportPDF}>
        📄 Export Rapport
      </button>
    </div>
  </header>

  {#if loading}
    <div class="loading">
      <div class="spinner"></div>
      <p>TIBET chains laden...</p>
    </div>
  {:else}
    <StatsCards {stats} />

    <section class="main-content">
      <div class="chains-panel">
        <h2>Recente Chains <span class="badge">{chains.length}</span></h2>
        <ChainList {chains} on:viewdetail={handleViewDetail} />
      </div>

      <div class="actors-panel">
        <h2>Actors <span class="badge">{actors.length}</span></h2>
        <ActorList {actors} />
      </div>
    </section>

    <!-- Threat Map - Below main content -->
    <section class="threat-section">
      <ThreatMap {threats} />
    </section>

    <footer>
      <p>Laatste update: {lastUpdate.toLocaleTimeString('nl-NL')}</p>
      <p class="tagline">Humotica • No More Black Box AI</p>
    </footer>
  {/if}

  <!-- Token Detail Modal -->
  <TokenDetail
    tokenId={selectedTokenId}
    visible={showTokenDetail}
    on:close={handleCloseDetail}
  />
</main>

<style>
  :global(*) {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
  }

  :global(body) {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, sans-serif;
    background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
    color: #e4e4e4;
    min-height: 100vh;
  }

  main {
    max-width: 1400px;
    margin: 0 auto;
    padding: 20px;
  }

  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 20px;
    background: rgba(255,255,255,0.05);
    border-radius: 12px;
    margin-bottom: 20px;
    backdrop-filter: blur(10px);
  }

  .logo {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .tibet-icon {
    font-size: 2.5rem;
  }

  h1 {
    font-size: 1.8rem;
    font-weight: 600;
    background: linear-gradient(90deg, #60a5fa, #a78bfa);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
  }

  .subtitle {
    color: #888;
    font-size: 0.9rem;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 16px;
  }

  .live-indicator {
    padding: 6px 12px;
    border-radius: 20px;
    background: rgba(255,255,255,0.1);
    font-size: 0.85rem;
  }

  .live-indicator.active {
    animation: pulse 2s infinite;
  }

  @keyframes pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.7; }
  }

  .toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
    font-size: 0.85rem;
    color: #888;
  }

  .export-btn {
    padding: 10px 20px;
    background: linear-gradient(90deg, #3b82f6, #8b5cf6);
    border: none;
    border-radius: 8px;
    color: white;
    font-weight: 500;
    cursor: pointer;
    transition: transform 0.2s, box-shadow 0.2s;
  }

  .export-btn:hover {
    transform: translateY(-2px);
    box-shadow: 0 4px 20px rgba(59, 130, 246, 0.4);
  }

  .loading {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 400px;
    gap: 20px;
  }

  .spinner {
    width: 50px;
    height: 50px;
    border: 3px solid rgba(255,255,255,0.1);
    border-top-color: #60a5fa;
    border-radius: 50%;
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    to { transform: rotate(360deg); }
  }

  .threat-section {
    margin-top: 20px;
  }

  .main-content {
    display: grid;
    grid-template-columns: 2fr 1fr;
    gap: 20px;
    margin-top: 20px;
  }

  .chains-panel, .actors-panel {
    background: rgba(255,255,255,0.05);
    border-radius: 12px;
    padding: 20px;
    backdrop-filter: blur(10px);
  }

  h2 {
    font-size: 1.1rem;
    margin-bottom: 16px;
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .badge {
    background: rgba(96, 165, 250, 0.2);
    color: #60a5fa;
    padding: 2px 8px;
    border-radius: 12px;
    font-size: 0.8rem;
  }

  footer {
    margin-top: 30px;
    text-align: center;
    color: #666;
    font-size: 0.85rem;
  }

  .tagline {
    margin-top: 8px;
    color: #888;
  }

  @media (max-width: 900px) {
    .main-content {
      grid-template-columns: 1fr;
    }

    header {
      flex-direction: column;
      gap: 16px;
    }
  }
</style>
