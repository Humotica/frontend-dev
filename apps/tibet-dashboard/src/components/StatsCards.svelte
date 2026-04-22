<script>
  export let stats = {};
</script>

<div class="stats-grid">
  <div class="stat-card">
    <div class="stat-icon">📊</div>
    <div class="stat-content">
      <div class="stat-value">{stats.tokens_today.toLocaleString()}</div>
      <div class="stat-label">Tokens Vandaag</div>
    </div>
  </div>

  <div class="stat-card">
    <div class="stat-icon">👥</div>
    <div class="stat-content">
      <div class="stat-value">{stats.actors_active}</div>
      <div class="stat-label">Actieve Actors</div>
    </div>
  </div>

  <div class="stat-card">
    <div class="stat-icon">🛡️</div>
    <div class="stat-content">
      <div class="stat-value">{(stats.avg_trust * 100).toFixed(0)}%</div>
      <div class="stat-label">Gem. Trust Score</div>
    </div>
  </div>

  <div class="stat-card" class:warning={stats.anomalies > 0}>
    <div class="stat-icon">{stats.anomalies > 0 ? '⚠️' : '✅'}</div>
    <div class="stat-content">
      <div class="stat-value">{stats.anomalies}</div>
      <div class="stat-label">Anomalies</div>
    </div>
  </div>
</div>

<style>
  .stats-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 16px;
  }

  .stat-card {
    background: rgba(255,255,255,0.05);
    border-radius: 12px;
    padding: 20px;
    display: flex;
    align-items: center;
    gap: 16px;
    transition: transform 0.2s, background 0.2s;
    border: 1px solid rgba(255,255,255,0.05);
  }

  .stat-card:hover {
    transform: translateY(-2px);
    background: rgba(255,255,255,0.08);
  }

  .stat-card.warning {
    border-color: rgba(251, 191, 36, 0.3);
    background: rgba(251, 191, 36, 0.1);
  }

  .stat-icon {
    font-size: 2rem;
  }

  .stat-value {
    font-size: 1.8rem;
    font-weight: 700;
    background: linear-gradient(90deg, #60a5fa, #a78bfa);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
  }

  .stat-card.warning .stat-value {
    background: linear-gradient(90deg, #fbbf24, #f59e0b);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
  }

  .stat-label {
    color: #888;
    font-size: 0.85rem;
    margin-top: 4px;
  }

  @media (max-width: 768px) {
    .stats-grid {
      grid-template-columns: repeat(2, 1fr);
    }
  }
</style>
