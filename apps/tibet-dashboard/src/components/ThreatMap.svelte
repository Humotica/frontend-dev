<script>
  import { onMount, onDestroy } from 'svelte';
  import L from 'leaflet';
  import 'leaflet/dist/leaflet.css';

  export let threats = [];

  let mapContainer;
  let map;
  let markers = [];
  let selectedThreat = null;

  // Country coordinates for geo lookup
  const countryCoords = {
    'Netherlands': [52.3676, 4.9041],
    'Poland': [51.9194, 19.1451],
    'Germany': [51.1657, 10.4515],
    'United States': [37.0902, -95.7129],
    'United Kingdom': [55.3781, -3.4360],
    'France': [46.2276, 2.2137],
    'Russia': [61.5240, 105.3188],
    'China': [35.8617, 104.1954],
    'Japan': [36.2048, 138.2529],
    'Australia': [-25.2744, 133.7751],
    'Brazil': [-14.2350, -51.9253],
    'India': [20.5937, 78.9629],
    'Canada': [56.1304, -106.3468],
    'Singapore': [1.3521, 103.8198],
    'South Korea': [35.9078, 127.7669],
    'Hong Kong': [22.3193, 114.1694],
    'Sweden': [60.1282, 18.6435],
    'Finland': [61.9241, 25.7482],
    'Norway': [60.4720, 8.4689],
    'Italy': [41.8719, 12.5674],
    'Spain': [40.4637, -3.7492],
    'Cloudflare': [37.7749, -122.4194], // SF headquarters
    'Unknown': [0, 0]
  };

  function getCoords(country) {
    // Add some randomness to prevent stacking
    const base = countryCoords[country] || countryCoords['Unknown'];
    return [
      base[0] + (Math.random() - 0.5) * 5,
      base[1] + (Math.random() - 0.5) * 5
    ];
  }

  function createPulsingIcon() {
    return L.divIcon({
      className: 'threat-marker',
      html: `
        <div class="pulse-ring"></div>
        <div class="pulse-core"></div>
      `,
      iconSize: [20, 20],
      iconAnchor: [10, 10]
    });
  }

  function initMap() {
    if (!mapContainer) return;

    // Dark theme map
    map = L.map(mapContainer, {
      center: [30, 0],
      zoom: 2,
      minZoom: 1,
      maxZoom: 8,
      zoomControl: true,
      attributionControl: true
    });

    // Dark tile layer (Carto Dark Matter - free)
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
      subdomains: 'abcd',
      maxZoom: 19
    }).addTo(map);

    updateMarkers();
  }

  function updateMarkers() {
    if (!map) return;

    // Clear existing markers
    markers.forEach(m => map.removeLayer(m));
    markers = [];

    // Add threat markers
    threats.forEach((threat, index) => {
      const coords = getCoords(threat.country);

      const marker = L.marker(coords, {
        icon: createPulsingIcon()
      }).addTo(map);

      // Popup content
      const popupContent = `
        <div class="threat-popup">
          <div class="threat-popup-header">🚫 Blocked Attack</div>
          <div class="threat-popup-ip">${threat.ip}</div>
          <div class="threat-popup-org">${threat.org || 'Unknown'}</div>
          <div class="threat-popup-path">${threat.method || 'GET'} ${threat.path}</div>
          <div class="threat-popup-country">📍 ${threat.country}</div>
          <div class="threat-popup-time">${new Date(threat.timestamp).toLocaleString('nl-NL')}</div>
        </div>
      `;

      marker.bindPopup(popupContent, {
        className: 'threat-popup-container'
      });

      // Click handler
      marker.on('click', () => {
        selectedThreat = threat;
      });

      markers.push(marker);
    });
  }

  // Watch for threat updates
  $: if (map && threats) {
    updateMarkers();
  }

  onMount(() => {
    initMap();
  });

  onDestroy(() => {
    if (map) {
      map.remove();
    }
  });

  function selectThreat(threat) {
    selectedThreat = threat;
    if (map && threat.country) {
      const coords = getCoords(threat.country);
      map.flyTo(coords, 5, { duration: 1 });
    }
  }

  function clearSelection() {
    selectedThreat = null;
  }

  $: totalThreats = threats.length;
  $: uniqueCountries = [...new Set(threats.map(t => t.country).filter(Boolean))].length;
</script>

<div class="threat-map-container">
  <div class="map-header">
    <h2>🌍 Global Threat Map</h2>
    <div class="stats">
      <span class="stat">
        <span class="stat-value">{totalThreats}</span>
        <span class="stat-label">blocked</span>
      </span>
      <span class="stat">
        <span class="stat-value">{uniqueCountries}</span>
        <span class="stat-label">countries</span>
      </span>
    </div>
  </div>

  <div class="map-content">
    <div class="map-wrapper" bind:this={mapContainer}></div>

    <div class="threat-sidebar">
      <h3>Recent Blocked Attacks</h3>

      {#if selectedThreat}
        <div class="threat-detail">
          <button class="close-btn" on:click={clearSelection}>×</button>
          <div class="detail-header">🚫 Attack Blocked</div>
          <div class="detail-ip">{selectedThreat.ip}</div>
          <div class="detail-row">
            <span class="label">Organization:</span>
            <span class="value">{selectedThreat.org || 'Unknown'}</span>
          </div>
          <div class="detail-row">
            <span class="label">Country:</span>
            <span class="value">{selectedThreat.country}</span>
          </div>
          <div class="detail-row">
            <span class="label">Target:</span>
            <span class="value code">{selectedThreat.method} {selectedThreat.path}</span>
          </div>
          <div class="detail-row">
            <span class="label">Timestamp:</span>
            <span class="value">{new Date(selectedThreat.timestamp).toLocaleString('nl-NL')}</span>
          </div>
          <div class="detail-row">
            <span class="label">Status:</span>
            <span class="value status-blocked">BLOCKED BY FORT KNOX</span>
          </div>
        </div>
      {:else}
        <div class="threat-list">
          {#each threats.slice(0, 10) as threat}
            <button class="threat-item" on:click={() => selectThreat(threat)}>
              <span class="threat-icon">🚫</span>
              <div class="threat-info">
                <span class="threat-ip">{threat.ip}</span>
                <span class="threat-path">{threat.path}</span>
              </div>
              <span class="threat-country">{threat.country?.slice(0, 3) || '?'}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .threat-map-container {
    background: rgba(0, 0, 0, 0.3);
    border-radius: 12px;
    padding: 20px;
    backdrop-filter: blur(10px);
  }

  .map-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 16px;
  }

  .map-header h2 {
    font-size: 1.2rem;
    margin: 0;
  }

  .stats {
    display: flex;
    gap: 20px;
  }

  .stat {
    text-align: center;
  }

  .stat-value {
    display: block;
    font-size: 1.5rem;
    font-weight: 700;
    color: #ef4444;
  }

  .stat-label {
    font-size: 0.7rem;
    color: #666;
    text-transform: uppercase;
  }

  .map-content {
    display: grid;
    grid-template-columns: 1fr 300px;
    gap: 16px;
    height: 400px;
  }

  .map-wrapper {
    border-radius: 8px;
    overflow: hidden;
    height: 100%;
  }

  .threat-sidebar {
    background: rgba(0, 0, 0, 0.3);
    border-radius: 8px;
    padding: 16px;
    overflow-y: auto;
  }

  .threat-sidebar h3 {
    font-size: 0.9rem;
    margin: 0 0 12px 0;
    color: #888;
  }

  .threat-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .threat-item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px;
    background: rgba(239, 68, 68, 0.1);
    border: 1px solid rgba(239, 68, 68, 0.2);
    border-radius: 6px;
    cursor: pointer;
    transition: all 0.2s;
    text-align: left;
    width: 100%;
    color: inherit;
  }

  .threat-item:hover {
    background: rgba(239, 68, 68, 0.2);
    border-color: rgba(239, 68, 68, 0.4);
    transform: translateX(4px);
  }

  .threat-icon {
    font-size: 1rem;
  }

  .threat-info {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .threat-ip {
    font-family: monospace;
    font-size: 0.8rem;
    color: #e4e4e4;
  }

  .threat-path {
    font-size: 0.7rem;
    color: #666;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .threat-country {
    font-size: 0.7rem;
    color: #888;
    background: rgba(255,255,255,0.1);
    padding: 2px 6px;
    border-radius: 8px;
    text-transform: uppercase;
  }

  /* Selected threat detail view */
  .threat-detail {
    position: relative;
    background: rgba(239, 68, 68, 0.1);
    border: 1px solid rgba(239, 68, 68, 0.3);
    border-radius: 8px;
    padding: 16px;
  }

  .close-btn {
    position: absolute;
    top: 8px;
    right: 8px;
    background: none;
    border: none;
    color: #888;
    font-size: 1.2rem;
    cursor: pointer;
    padding: 4px 8px;
  }

  .close-btn:hover {
    color: #fff;
  }

  .detail-header {
    font-size: 0.9rem;
    font-weight: 600;
    color: #ef4444;
    margin-bottom: 8px;
  }

  .detail-ip {
    font-family: monospace;
    font-size: 1.1rem;
    color: #fff;
    margin-bottom: 12px;
  }

  .detail-row {
    display: flex;
    justify-content: space-between;
    padding: 6px 0;
    border-bottom: 1px solid rgba(255,255,255,0.05);
    font-size: 0.8rem;
  }

  .detail-row .label {
    color: #888;
  }

  .detail-row .value {
    color: #e4e4e4;
    text-align: right;
  }

  .detail-row .value.code {
    font-family: monospace;
    font-size: 0.75rem;
  }

  .status-blocked {
    color: #ef4444 !important;
    font-weight: 600;
  }

  /* Leaflet marker styles */
  :global(.threat-marker) {
    background: none;
    border: none;
  }

  :global(.pulse-ring) {
    position: absolute;
    width: 30px;
    height: 30px;
    top: -5px;
    left: -5px;
    border-radius: 50%;
    background: rgba(239, 68, 68, 0.3);
    animation: pulse-ring 2s ease-out infinite;
  }

  :global(.pulse-core) {
    position: absolute;
    width: 12px;
    height: 12px;
    top: 4px;
    left: 4px;
    border-radius: 50%;
    background: #ef4444;
    box-shadow: 0 0 10px #ef4444;
  }

  @keyframes pulse-ring {
    0% {
      transform: scale(0.5);
      opacity: 1;
    }
    100% {
      transform: scale(2);
      opacity: 0;
    }
  }

  /* Popup styles */
  :global(.threat-popup-container .leaflet-popup-content-wrapper) {
    background: rgba(20, 20, 35, 0.95);
    color: #e4e4e4;
    border-radius: 8px;
    border: 1px solid rgba(239, 68, 68, 0.3);
  }

  :global(.threat-popup-container .leaflet-popup-tip) {
    background: rgba(20, 20, 35, 0.95);
  }

  :global(.threat-popup) {
    padding: 4px;
  }

  :global(.threat-popup-header) {
    font-weight: 600;
    color: #ef4444;
    margin-bottom: 8px;
  }

  :global(.threat-popup-ip) {
    font-family: monospace;
    font-size: 1rem;
    margin-bottom: 4px;
  }

  :global(.threat-popup-org) {
    color: #888;
    font-size: 0.8rem;
  }

  :global(.threat-popup-path) {
    font-family: monospace;
    font-size: 0.8rem;
    color: #fbbf24;
    margin: 8px 0;
  }

  :global(.threat-popup-country) {
    font-size: 0.8rem;
  }

  :global(.threat-popup-time) {
    font-size: 0.75rem;
    color: #666;
    margin-top: 4px;
  }

  @media (max-width: 900px) {
    .map-content {
      grid-template-columns: 1fr;
      height: auto;
    }

    .map-wrapper {
      height: 300px;
    }

    .threat-sidebar {
      max-height: 300px;
    }
  }
</style>
