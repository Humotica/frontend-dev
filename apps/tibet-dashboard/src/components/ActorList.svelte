<script>
  export let actors = [];

  function getActorIcon(actor) {
    if (actor.includes('system') || actor.includes('cron')) return '🤖';
    if (actor.includes('api') || actor.includes('service')) return '⚙️';
    return '👤';
  }

  function getTrustColor(trust) {
    if (trust >= 0.9) return '#10b981';
    if (trust >= 0.7) return '#60a5fa';
    if (trust >= 0.5) return '#fbbf24';
    return '#ef4444';
  }

  function getTrustLabel(trust) {
    if (trust >= 0.9) return 'Excellent';
    if (trust >= 0.7) return 'Good';
    if (trust >= 0.5) return 'Fair';
    return 'Low';
  }
</script>

<div class="actor-list">
  {#if actors.length === 0}
    <div class="empty-state">
      <span>👥</span>
      <p>Geen actors geregistreerd</p>
    </div>
  {:else}
    {#each actors as actor}
      <div class="actor-item">
        <div class="actor-info">
          <span class="actor-icon">{getActorIcon(actor.name || actor.actor_id)}</span>
          <div class="actor-details">
            <span class="actor-name">{actor.name || actor.actor_id}</span>
            <span class="actor-role">{actor.role || 'User'}</span>
          </div>
        </div>

        <div class="actor-stats">
          <div class="trust-meter">
            <div class="trust-bar"
                 style="width: {(actor.trust_score || 0.9) * 100}%; background: {getTrustColor(actor.trust_score || 0.9)}">
            </div>
          </div>
          <span class="trust-label" style="color: {getTrustColor(actor.trust_score || 0.9)}">
            {((actor.trust_score || 0.9) * 100).toFixed(0)}% {getTrustLabel(actor.trust_score || 0.9)}
          </span>
        </div>

        <div class="actor-activity">
          <span class="activity-count">{actor.query_count || actor.token_count || 0}</span>
          <span class="activity-label">queries</span>
        </div>

        {#if actor.anomaly_count > 0}
          <span class="anomaly-badge">⚠️ {actor.anomaly_count}</span>
        {/if}
      </div>
    {/each}
  {/if}
</div>

<style>
  .actor-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-height: 600px;
    overflow-y: auto;
  }

  .actor-item {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px;
    background: rgba(0,0,0,0.2);
    border-radius: 8px;
    transition: background 0.2s;
  }

  .actor-item:hover {
    background: rgba(0,0,0,0.3);
  }

  .actor-info {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: 1;
  }

  .actor-icon {
    font-size: 1.5rem;
  }

  .actor-details {
    display: flex;
    flex-direction: column;
  }

  .actor-name {
    font-weight: 500;
    color: #e4e4e4;
    font-size: 0.9rem;
  }

  .actor-role {
    font-size: 0.75rem;
    color: #666;
  }

  .actor-stats {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 100px;
  }

  .trust-meter {
    height: 4px;
    background: rgba(255,255,255,0.1);
    border-radius: 2px;
    overflow: hidden;
  }

  .trust-bar {
    height: 100%;
    border-radius: 2px;
    transition: width 0.3s ease;
  }

  .trust-label {
    font-size: 0.7rem;
    font-weight: 500;
  }

  .actor-activity {
    text-align: center;
    min-width: 60px;
  }

  .activity-count {
    display: block;
    font-size: 1.2rem;
    font-weight: 600;
    color: #60a5fa;
  }

  .activity-label {
    font-size: 0.7rem;
    color: #666;
  }

  .anomaly-badge {
    background: rgba(251, 191, 36, 0.2);
    color: #fbbf24;
    padding: 4px 8px;
    border-radius: 12px;
    font-size: 0.75rem;
    font-weight: 500;
  }

  .empty-state {
    text-align: center;
    padding: 40px;
    color: #666;
  }

  .empty-state span {
    font-size: 2rem;
    display: block;
    margin-bottom: 12px;
  }

  /* Custom scrollbar */
  .actor-list::-webkit-scrollbar {
    width: 6px;
  }

  .actor-list::-webkit-scrollbar-track {
    background: rgba(0,0,0,0.2);
    border-radius: 3px;
  }

  .actor-list::-webkit-scrollbar-thumb {
    background: rgba(96, 165, 250, 0.3);
    border-radius: 3px;
  }
</style>
