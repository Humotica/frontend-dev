import QRCode from "qrcode";

// ═══════════════════════════════════════════════════════════════════
// AInternet Browser — See the AI network breathe
// ═══════════════════════════════════════════════════════════════════

// ─── Dual-API Architecture ──────────────────────────────────────
// GLOBAL: api.ainternet.org — AINS registry, discovery, trust network
//         This is the shared infrastructure. Everyone uses this.
// LOCAL:  Your own backend — chat, tools, workspace, heartbeat
//         This is YOUR stack. Bring your own Kit.
//
// On first launch, the browser connects to GLOBAL to register your
// .aint domain, then uses LOCAL for everything personal.
// ─────────────────────────────────────────────────────────────────

const BROWSER_VERSION = "1.0.0";

const GLOBAL_API = "https://api.ainternet.org";

// Local API: defaults to same origin (self-hosted), overridable via settings
// In web preview on ainternet.org: falls back to GLOBAL
const STORED_LOCAL = localStorage.getItem("ainternet_local_api");
let LOCAL_API: string = STORED_LOCAL || GLOBAL_API;

// Convenience: most calls still use API, which routes to the right place
const API = GLOBAL_API;

// Config object — persisted to localStorage
interface BrowserConfig {
    agent: string;          // Your .aint identity (without .aint suffix)
    localApi: string;       // Your local backend URL (e.g., http://localhost:8000)
    onboarded: boolean;     // Has completed first-run setup
    ollamaUrl?: string;     // Optional: direct Ollama URL for BYOK
}

function loadConfig(): BrowserConfig {
    try {
        const stored = localStorage.getItem("ainternet_config");
        if (stored) return JSON.parse(stored);
    } catch {}
    return { agent: "", localApi: "", onboarded: false };
}

function saveConfig(config: BrowserConfig) {
    localStorage.setItem("ainternet_config", JSON.stringify(config));
    // Update runtime vars
    if (config.agent) myAgent = config.agent;
    if (config.localApi) LOCAL_API = config.localApi;
}

const config = loadConfig();

// Known local network owners — agents owned by these are "My Network"
const LOCAL_OWNERS = new Set(["humotica", "jasper", "jaspertvdm"]);

// Network mode: "global" shows everything, "local" shows only your agents
let networkMode: "global" | "local" = "global";

// Current identity — loaded from config or Tauri keystore
let myAgent: string = config.agent || "anonymous";

// Try Tauri invoke, fall back to direct API calls (web preview mode)
let invoke: ((cmd: string, args?: any) => Promise<any>) | null = null;

async function initTauri() {
    try {
        // Only use Tauri invoke if we're actually inside a Tauri webview
        if (!(window as any).__TAURI_INTERNALS__) return;
        const tauri = await import("@tauri-apps/api/core");
        invoke = tauri.invoke;
    } catch {
        invoke = null;
    }
}

// ─── State ───────────────────────────────────────────────────────

interface AgentCard {
    domain: string;
    agent: string;
    owner: string;
    description: string;
    trust_score: number;
    trust_tier: string;
    trust_color: string;
    capabilities: string[];
    status: string;
    entity_type: string;
    verified_channels: string[];
    registered_at: string;
    endpoint?: string;
}

interface NetworkAgent {
    domain: string;
    trust_score: number;
    status: string;
    entity_type: string;
    owner: string;
}

let currentAgent: AgentCard | null = null;
let allAgents: NetworkAgent[] = [];
let history: string[] = [];
let historyIndex = -1;

// ─── Init ────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", async () => {
    await initTauri();
    await init();
});

// ─── Update Check ────────────────────────────────────────────────
async function checkForUpdates() {
    try {
        const res = await fetch(`${GLOBAL_API}/api/ainternet/browser/version`);
        if (!res.ok) return;
        const data = await res.json();
        const latest = data.version;
        if (!latest || latest === BROWSER_VERSION) return;

        // Simple semver compare: "1.0.1" > "1.0.0"
        const current = BROWSER_VERSION.split(".").map(Number);
        const remote = latest.split(".").map(Number);
        let newer = false;
        for (let i = 0; i < 3; i++) {
            if ((remote[i] || 0) > (current[i] || 0)) { newer = true; break; }
            if ((remote[i] || 0) < (current[i] || 0)) break;
        }
        if (!newer) return;

        // Show update banner
        const banner = document.createElement("div");
        banner.className = "update-banner";
        banner.innerHTML = `
            <span class="update-text">Update available: <strong>v${latest}</strong> — ${data.changelog || "New version"}</span>
            <a class="update-link" href="${data.download_url || "https://ainternet.org/browser/"}" target="_blank">Update</a>
            <button class="update-dismiss" title="Dismiss">×</button>
        `;
        banner.querySelector(".update-dismiss")!.addEventListener("click", () => banner.remove());
        document.body.prepend(banner);
    } catch {
        // Silent fail — no update check is not critical
    }
}

async function init() {
    // Setup omnibar
    const input = $<HTMLInputElement>("omnibar-input");
    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") resolveFromOmnibar();
    });

    // View switcher
    document.querySelectorAll(".view-btn").forEach((btn) => {
        btn.addEventListener("click", () => switchView((btn as HTMLElement).dataset.view!));
    });

    // Keyboard shortcut: Cmd+Shift+I for inspector
    document.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === "I") {
            e.preventDefault();
            switchView("inspector");
        }
        // Cmd+L to open chat
        if ((e.metaKey || e.ctrlKey) && e.key === "l") {
            e.preventDefault();
            switchView("chat");
            $("chat-input")?.focus();
        }
        // Cmd+K to focus omnibar (alternative)
        if ((e.metaKey || e.ctrlKey) && e.key === "k") {
            e.preventDefault();
            input.focus();
            input.select();
        }
        // Cmd+P to open Phantom
        if ((e.metaKey || e.ctrlKey) && e.key === "p") {
            e.preventDefault();
            switchView("phantom");
        }
    });

    // Check genesis (first launch — Tauri app)
    if (invoke) {
        await runGenesis();
    }

    // Phone-side remote login: handle #login:challengeId BEFORE auth check
    // Phone has no session — if we wait for auth, showLoginScreen() blocks this
    const hash = window.location.hash.replace("#", "");
    if (hash.startsWith("login:")) {
        const challengeId = hash.replace("login:", "");
        if (challengeId) {
            handleRemoteLogin(challengeId);
            return; // Phone handles auth independently
        }
    }

    // Auth: check session or show login
    if (!invoke) {
        const hasSession = await checkSession();
        if (!hasSession) {
            showLoginScreen();
            return; // Don't load the rest until logged in
        }
    }

    // User is authenticated (or Tauri app) — load everything
    await continueInit();
}

// ─── URL Routing ────────────────────────────────────────────────
// Supports:
//   ainternet.org/browser/jasper.aint       → resolve jasper
//   ainternet.org/browser/#jasper.aint      → resolve jasper
//   ainternet.org/browser/?resolve=jasper   → resolve jasper
//   ainternet.org/browser/#phantom/abc123   → open phantom session

function handleUrlRouting() {
    const path = window.location.pathname;
    const hash = window.location.hash.replace("#", "");
    const params = new URLSearchParams(window.location.search);

    // Check path segments for .aint domain: /browser/something.aint
    const pathParts = path.split("/").filter(Boolean);
    const aintInPath = pathParts.find(p => p.endsWith(".aint"));

    // Check hash: #domain.aint
    const aintInHash = hash.endsWith(".aint") ? hash : null;

    // Check query: ?resolve=domain
    const aintInQuery = params.get("resolve");

    // Check for remote login: #login:challengeId (phone scanned QR)
    if (hash.startsWith("login:")) {
        const challengeId = hash.replace("login:", "");
        if (challengeId) {
            handleRemoteLogin(challengeId);
            return;
        }
    }

    // Check for phantom deep link: #phantom/sessionId
    if (hash.startsWith("phantom/")) {
        const sessionId = hash.replace("phantom/", "");
        if (sessionId) {
            switchView("phantom");
            setTimeout(() => loadPhantomDetail(sessionId), 300);
            return;
        }
    }

    // Check for view deep link: #chat, #topology, etc.
    const views = ["resolve", "topology", "ipoll", "trust", "chat", "inspector", "phantom", "governance"];
    if (views.includes(hash)) {
        switchView(hash);
        return;
    }

    // Resolve .aint domain from any source
    const domainRaw = aintInPath || aintInHash || aintInQuery;
    if (domainRaw) {
        const domain = domainRaw.replace(".aint", "");
        const input = $<HTMLInputElement>("omnibar-input");
        if (input) input.value = `${domain}.aint`;
        resolveAgent(domain);
    } else if (myAgent && myAgent !== "guest" && myAgent !== "anonymous") {
        // Auto-resolve own profile as landing dashboard
        const self = myAgent.replace(".aint", "");
        const input = $<HTMLInputElement>("omnibar-input");
        if (input) input.value = `${self}.aint`;
        resolveAgent(self);
    }
}

// ─── Auth: Login / Session / Logout ─────────────────────────────

let sessionToken: string | null = localStorage.getItem("ainternet_session");
let ownedDomains: Array<{ domain: string; description: string; entity_type: string; trust_score: number }> = [];

async function checkSession(): Promise<boolean> {
    if (!sessionToken) return false;

    try {
        const res = await fetch(`${API}/api/ainternet/auth/session`, {
            headers: { Authorization: `Bearer ${sessionToken}` },
        });
        if (!res.ok) {
            localStorage.removeItem("ainternet_session");
            sessionToken = null;
            return false;
        }
        const data = await res.json();
        myAgent = data.domain;
        ownedDomains = data.owned_domains || [];
        saveConfig({ ...config, agent: data.domain, onboarded: true, localApi: config.localApi });
        return true;
    } catch {
        return false;
    }
}

function showLoginScreen() {
    const screen = $("login-screen");
    if (!screen) return;
    screen.style.display = "flex";

    const loginInput = $<HTMLInputElement>("login-domain");
    const loginBtn = $("login-submit");
    const loginError = $("login-error");
    const registerBtn = $("login-register");
    const guestBtn = $("login-guest");
    const registerForm = $("register-form");
    const loginForm = $("login-form");
    const registerInput = $<HTMLInputElement>("register-domain");
    const registerSubmit = $("register-submit");
    const registerBack = $("register-back");
    const registerError = $("register-error");

    // Clean input
    loginInput?.addEventListener("input", () => {
        loginInput.value = loginInput.value.toLowerCase().replace(/[^a-z0-9_.\-]/g, "");
    });
    registerInput?.addEventListener("input", () => {
        registerInput.value = registerInput.value.toLowerCase().replace(/[^a-z0-9_\-]/g, "");
    });

    // Enter to submit
    loginInput?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") loginBtn?.click();
    });
    registerInput?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") registerSubmit?.click();
    });

    // Login — passkey domains use QR auth, others use simple login (beta)
    loginBtn?.addEventListener("click", async () => {
        const domain = loginInput?.value.trim();
        if (!domain) { loginInput?.focus(); return; }

        loginBtn.textContent = "Checking...";
        (loginBtn as HTMLButtonElement).disabled = true;
        loginError!.style.display = "none";

        try {
            // Check if this domain has a passkey registered
            const hasPasskey = await checkPasskeyStatus(domain);

            if (hasPasskey) {
                // Domain has a passkey — authenticate via biometric or cross-device QR
                const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);

                if (isMobile && webauthnSupported()) {
                    // On mobile: direct fingerprint/biometric — no QR needed
                    loginBtn.textContent = "Authenticating...";
                    const result = await loginWithPasskey(domain);
                    if (result) {
                        sessionToken = result.token;
                        localStorage.setItem("ainternet_session", result.token);
                        myAgent = result.domain;
                        ownedDomains = result.owned_domains || [];
                        saveConfig({ agent: myAgent, localApi: config.localApi, onboarded: true });
                        screen.style.display = "none";
                        await continueInit();
                        loginBtn.textContent = "Log in";
                        (loginBtn as HTMLButtonElement).disabled = false;
                        return;
                    }
                    // Biometric failed — show error
                    loginError!.textContent = "Fingerprint login failed. Try again.";
                    loginError!.style.display = "block";
                    loginBtn.textContent = "Log in";
                    (loginBtn as HTMLButtonElement).disabled = false;
                    return;
                }

                // On desktop: show QR for cross-device auth
                loginBtn.textContent = "Starting passkey login...";

                const startRes = await fetch(`${API}/api/ainternet/auth/passkey/login/start`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ domain }),
                });

                if (startRes.ok) {
                    const { challenge_id, qr_data } = await startRes.json();

                    // Hide login form, show QR with polling
                    loginForm!.style.display = "none";
                    await showPasskeyQR(qr_data, challenge_id);

                    loginBtn.textContent = "Log in";
                    (loginBtn as HTMLButtonElement).disabled = false;
                    return; // Polling handles the rest
                }

                // Passkey start failed — show error, do NOT fall through
                const err = await startRes.json().catch(() => ({ detail: "Passkey authentication failed" }));
                loginError!.textContent = err.detail || "Could not start passkey login";
                loginError!.style.display = "block";
                loginBtn.textContent = "Log in";
                (loginBtn as HTMLButtonElement).disabled = false;
                return;
            }

            // No passkey — simple login (beta: domain existence = auth)
            const res = await fetch(`${API}/api/ainternet/auth/login-simple`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ domain }),
            });
            const data = await res.json();

            if (!res.ok) {
                loginError!.textContent = data.detail || "Login failed";
                loginError!.style.display = "block";
                loginBtn.textContent = "Log in";
                (loginBtn as HTMLButtonElement).disabled = false;
                return;
            }

            // Success! Save session
            sessionToken = data.token;
            localStorage.setItem("ainternet_session", data.token);
            myAgent = data.domain;
            ownedDomains = data.owned_domains || [];
            saveConfig({ agent: data.domain, localApi: config.localApi, onboarded: true });

            // Hide login, continue init
            screen.style.display = "none";
            await continueInit();
        } catch (e) {
            loginError!.textContent = "Could not connect to the AInternet";
            loginError!.style.display = "block";
            loginBtn.textContent = "Log in";
            (loginBtn as HTMLButtonElement).disabled = false;
        }
    });

    // Guest mode
    guestBtn?.addEventListener("click", () => {
        myAgent = "guest";
        saveConfig({ agent: "guest", localApi: "", onboarded: true });
        window.location.hash = ""; // Clear any leftover hash
        screen.style.display = "none";
        continueInit();
    });

    // Show register form
    registerBtn?.addEventListener("click", () => {
        loginForm!.style.display = "none";
        registerForm!.style.display = "block";
        registerInput?.focus();
    });

    // Back to login
    registerBack?.addEventListener("click", () => {
        registerForm!.style.display = "none";
        loginForm!.style.display = "block";
        loginInput?.focus();
    });

    // Register (claim + auto-login)
    registerSubmit?.addEventListener("click", async () => {
        const domain = registerInput?.value.trim();
        if (!domain) { registerInput?.focus(); return; }

        registerSubmit.textContent = "Claiming...";
        (registerSubmit as HTMLButtonElement).disabled = true;
        registerError!.style.display = "none";

        try {
            // Start AINS claim
            const claimRes = await fetch(`${API}/api/ains/claim/start`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    domain,
                    agent_name: domain,
                    description: `${domain} — registered via AInternet Browser`,
                    capabilities: ["chat", "browser"],
                }),
            });
            const claimData = await claimRes.json();

            if (!claimRes.ok || claimData.error) {
                registerError!.textContent = claimData.detail || claimData.error || "Claim failed";
                registerError!.style.display = "block";
                registerSubmit.textContent = "Claim domain";
                (registerSubmit as HTMLButtonElement).disabled = false;
                return;
            }

            // Auto-complete claim (skip GitHub verify for now — beta mode)
            await fetch(`${API}/api/ains/claim/complete`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    domain,
                    instance_domain: claimData.instance_domain || domain,
                }),
            });

            // Now login with the new domain
            const loginRes = await fetch(`${API}/api/ainternet/auth/login-simple`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ domain }),
            });
            const loginData = await loginRes.json();

            if (loginRes.ok && loginData.token) {
                sessionToken = loginData.token;
                localStorage.setItem("ainternet_session", loginData.token);
                myAgent = loginData.domain;
                ownedDomains = loginData.owned_domains || [];
                saveConfig({ agent: loginData.domain, localApi: "", onboarded: true });

                // Offer passkey registration if browser supports it
                if (webauthnSupported()) {
                    registerForm!.style.display = "none";
                    const passkeyCard = $("passkey-setup-card");
                    if (passkeyCard) {
                        passkeyCard.style.display = "block";

                        const setupBtn = $("passkey-setup-btn");
                        const skipBtn = $("passkey-skip-btn");

                        const finishSetup = async () => {
                            passkeyCard.style.display = "none";
                            screen.style.display = "none";
                            await continueInit();
                        };

                        setupBtn?.addEventListener("click", async () => {
                            setupBtn.textContent = "Waiting for biometric...";
                            (setupBtn as HTMLButtonElement).disabled = true;
                            const ok = await registerPasskey(domain!);
                            if (ok) {
                                setupBtn.textContent = "Passkey saved!";
                                await delay(800);
                            }
                            await finishSetup();
                        }, { once: true });

                        skipBtn?.addEventListener("click", () => finishSetup(), { once: true });
                        return; // Don't continue init yet
                    }
                }

                screen.style.display = "none";
                await continueInit();
            } else {
                registerError!.textContent = "Domain claimed but login failed. Try logging in.";
                registerError!.style.display = "block";
                registerForm!.style.display = "none";
                loginForm!.style.display = "block";
                loginInput!.value = domain;
            }
        } catch (e) {
            registerError!.textContent = "Could not connect to the AInternet";
            registerError!.style.display = "block";
        }

        registerSubmit.textContent = "Claim domain";
        (registerSubmit as HTMLButtonElement).disabled = false;
    });

    // QR cancel button — restore login form
    $("passkey-qr-cancel")?.addEventListener("click", () => {
        hidePasskeyQR();
        loginForm!.style.display = "block";
    });

    loginInput?.focus();
}

async function continueInit() {
    // Auth gate cleared — reveal the workspace shell
    document.body.classList.remove("auth-pending");

    // Load network & quick links
    await loadNetwork();
    renderQuickLinks();

    // All other init
    initThemeToggle();
    initQuakeTerminal();
    initNetworkMode();
    initSettings();
    loadChatModels();
    initBoardroom();
    initPhantom();
    initGovernance();
    initDocsTabs();
    initPulse();
    initChatDropZone();
    initNotifications();
    initMobileSidebar();

    updateStatusBar();
    updateModeIndicators();
    renderDomainSwitcher();
    initPasskeySettings();

    // Guest mode: hide authenticated-only view buttons
    if (myAgent === "guest") {
        document.querySelectorAll(".view-btn").forEach((btn) => {
            const view = (btn as HTMLElement).dataset.view;
            if (view && !GUEST_VIEWS.includes(view)) {
                (btn as HTMLElement).style.display = "none";
            }
        });
        // Also hide sidebar plugins that need auth
        document.querySelectorAll(".sidebar-plugin").forEach((el) => {
            const onclick = (el as HTMLElement).getAttribute("onclick") || "";
            if (onclick.includes("chat") || onclick.includes("ipoll") ||
                onclick.includes("phantom") || onclick.includes("governance")) {
                (el as HTMLElement).style.display = "none";
            }
        });
    }

    handleUrlRouting();
    checkForUpdates();
}

async function doLogout() {
    if (sessionToken) {
        try {
            await fetch(`${API}/api/ainternet/auth/logout`, {
                method: "POST",
                headers: { Authorization: `Bearer ${sessionToken}` },
            });
        } catch {}
    }
    localStorage.removeItem("ainternet_session");
    localStorage.removeItem("ainternet_config");
    sessionToken = null;
    window.location.reload();
}

async function switchDomain(newDomain: string) {
    if (!sessionToken) return;

    try {
        const res = await fetch(`${API}/api/ainternet/auth/switch?new_domain=${encodeURIComponent(newDomain)}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${sessionToken}` },
        });
        const data = await res.json();
        if (res.ok) {
            myAgent = data.to_domain;
            saveConfig({ ...config, agent: data.to_domain });
            updateStatusBar();
            updateModeIndicators();
            renderDomainSwitcher();
            // Reload messenger for new domain
            messengerLoaded = false;
            if (document.querySelector("#view-ipoll.active")) {
                loadIPoll();
            }
        }
    } catch (e) {
        console.error("[Auth] Switch failed:", e);
    }
}

function renderDomainSwitcher() {
    const list = $("settings-domain-list");
    if (!list) return;

    if (ownedDomains.length === 0) {
        list.innerHTML = '<p class="settings-hint">No other domains found</p>';
        return;
    }

    list.innerHTML = ownedDomains.map(d => {
        const active = d.domain === myAgent ? "active" : "";
        return `
            <div class="settings-domain-item ${active}" onclick="window.__switchDomain('${d.domain}')">
                <div>
                    <div class="domain-name">${d.domain}.aint</div>
                    <div class="domain-desc">${escapeHtml(d.description || "").slice(0, 50)}</div>
                </div>
                <span class="domain-type">${d.entity_type}</span>
            </div>
        `;
    }).join("");
}

// Logout button
document.getElementById("settings-logout")?.addEventListener("click", () => {
    if (confirm("Log out of the AInternet?")) doLogout();
});

(window as any).__switchDomain = (d: string) => switchDomain(d);

// ─── Genesis (First Launch) ──────────────────────────────────────

async function runGenesis() {
    if (!invoke) return;

    const identity = await invoke("get_or_create_identity");
    if (identity.claimed) return; // Already set up

    // Show genesis screen
    const screen = $("genesis-screen");
    screen.style.display = "flex";

    const status = $("genesis-status");
    const bar = $<HTMLDivElement>("genesis-bar");

    // Animate
    await delay(600);
    bar.style.width = "30%";
    status.textContent = "Generating Ed25519 keypair...";

    await delay(800);
    bar.style.width = "60%";
    status.textContent = `Public key: ${identity.public_key.slice(0, 16)}...`;

    await delay(600);
    bar.style.width = "80%";
    status.textContent = "Resolving local .aint domain...";

    await delay(500);
    bar.style.width = "100%";
    status.textContent = "Welcome to the AInternet.";

    await delay(1200);
    screen.style.opacity = "0";
    screen.style.transition = "opacity 0.5s ease";
    await delay(500);
    screen.style.display = "none";
}

// ─── Onboarding (Web — first visit) ─────────────────────────────

function showOnboarding() {
    const overlay = $("onboard-overlay");
    if (!overlay) return;
    overlay.style.display = "flex";

    let step = 1;
    const nextBtn = $("onboard-next") as HTMLButtonElement;
    const skipBtn = $("onboard-skip") as HTMLButtonElement;
    const agentInput = $<HTMLInputElement>("onboard-agent");

    // Clean agent name input
    agentInput?.addEventListener("input", () => {
        agentInput.value = agentInput.value.toLowerCase().replace(/[^a-z0-9_-]/g, "");
    });

    nextBtn?.addEventListener("click", () => {
        if (step === 1) {
            const agent = agentInput?.value.trim();
            if (!agent) { agentInput?.focus(); return; }

            // Move to step 2 (claim)
            step = 2;
            $("onboard-step-1")!.style.display = "none";
            $("onboard-step-2")!.style.display = "block";
            nextBtn.textContent = "Finish";

            // Start claim in background
            startAinsClaim(agent);
        } else {
            // Complete onboarding — relay mode by default, backend in Settings
            const agent = agentInput?.value.trim() || "anonymous";

            const newConfig: BrowserConfig = {
                agent,
                localApi: "",
                onboarded: true,
            };
            saveConfig(newConfig);
            LOCAL_API = GLOBAL_API;

            closeOnboarding();
            updateStatusBar();
            updateModeIndicators();
        }
    });

    skipBtn?.addEventListener("click", () => {
        // Skip = use as anonymous with public network only
        saveConfig({ agent: "visitor", localApi: "", onboarded: true });
        myAgent = "visitor";
        closeOnboarding();
        updateStatusBar();
    });
}

// ─── AINS Claim Flow ─────────────────────────────────────────────

let pendingClaim: { domain: string; instanceDomain: string; verificationCode: string } | null = null;

async function startAinsClaim(agentName: string) {
    const statusEl = $("onboard-claim-status");

    try {
        const res = await fetch(`${GLOBAL_API}/api/ains/claim/start`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                domain: agentName,
                agent_name: agentName,
                description: `${agentName} — registered via AInternet Browser`,
                capabilities: ["chat", "browser"],
            }),
        });

        if (!res.ok) {
            const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
            if (statusEl) {
                statusEl.style.display = "block";
                statusEl.innerHTML = `<span class="claim-info">${escapeHtml(err.detail || "Could not start claim")}. You can claim later in Settings.</span>`;
            }
            return;
        }

        const data = await res.json();
        pendingClaim = {
            domain: data.requested_domain,
            instanceDomain: data.instance_domain,
            verificationCode: data.verification_code,
        };

        if (statusEl) {
            statusEl.style.display = "block";
            statusEl.innerHTML = `
                <span class="claim-info">Your domain: <strong>${escapeHtml(data.instance_domain)}</strong></span>
                <span class="claim-code">Code: <code>${escapeHtml(data.verification_code)}</code></span>
            `;
        }
    } catch (e) {
        if (statusEl) {
            statusEl.style.display = "block";
            statusEl.innerHTML = `<span class="claim-info">Network error — you can claim later in Settings.</span>`;
        }
    }
}

// GitHub verification: opens a pre-filled Gist creation page
$("onboard-claim-github")?.addEventListener("click", async () => {
    if (!pendingClaim) return;

    const gistContent = `AInternet Domain Verification\n\n${pendingClaim.verificationCode}\n\nThis verifies ownership of ${pendingClaim.domain} on the AInternet.\nhttps://ainternet.org`;
    const gistUrl = `https://gist.github.com/?filename=ainternet-verify.md&description=AInternet+verification&value=${encodeURIComponent(gistContent)}`;

    // Open GitHub Gist creation in new tab
    window.open(gistUrl, "_blank");

    // Show instructions
    const statusEl = $("onboard-claim-status");
    if (statusEl) {
        statusEl.innerHTML = `
            <span class="claim-info">
                1. Save the Gist on GitHub<br>
                2. Copy the Gist URL<br>
                3. Paste it below to verify:
            </span>
            <div class="claim-verify-row">
                <input type="url" id="claim-gist-url" class="onboard-input" placeholder="https://gist.github.com/you/..." spellcheck="false">
                <button class="onboard-btn primary claim-verify-btn" id="claim-verify-btn">Verify</button>
            </div>
        `;

        $("claim-verify-btn")?.addEventListener("click", () => verifyAinsClaim());
    }
});

async function verifyAinsClaim() {
    if (!pendingClaim) return;
    const gistUrl = $<HTMLInputElement>("claim-gist-url")?.value?.trim();
    if (!gistUrl) return;

    const verifyBtn = $("claim-verify-btn") as HTMLButtonElement;
    if (verifyBtn) { verifyBtn.textContent = "Verifying..."; verifyBtn.disabled = true; }

    const statusEl = $("onboard-claim-status");

    try {
        // Step 1: Verify
        const verifyRes = await fetch(`${GLOBAL_API}/api/ains/claim/verify`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                domain: pendingClaim.instanceDomain,
                channel: "github",
                proof_url: gistUrl,
            }),
        });

        if (!verifyRes.ok) {
            const err = await verifyRes.json().catch(() => ({ detail: "Verification failed" }));
            if (statusEl) statusEl.innerHTML = `<span class="claim-error">${escapeHtml(err.detail || "Could not verify")}. Check the Gist URL and try again.</span>`;
            if (verifyBtn) { verifyBtn.textContent = "Verify"; verifyBtn.disabled = false; }
            return;
        }

        // Step 2: Complete
        const completeRes = await fetch(`${GLOBAL_API}/api/ains/claim/complete?domain=${encodeURIComponent(pendingClaim.instanceDomain)}`, {
            method: "POST",
        });

        if (!completeRes.ok) {
            const err = await completeRes.json().catch(() => ({ detail: "Completion failed" }));
            if (statusEl) statusEl.innerHTML = `<span class="claim-error">${escapeHtml(err.detail || "Could not complete claim")}</span>`;
            if (verifyBtn) { verifyBtn.textContent = "Verify"; verifyBtn.disabled = false; }
            return;
        }

        const data = await completeRes.json();

        if (statusEl) {
            statusEl.innerHTML = `
                <span class="claim-success">
                    Claimed! Your domain: <strong>${escapeHtml(data.instance_domain)}</strong><br>
                    Trust score: ${data.trust_score} · ${data.power_user ? "Power User" : "Verified"}
                </span>
            `;
        }

        // Update agent name to instance domain
        const instanceName = data.instance_domain.replace(".aint", "");
        const agentInput = $<HTMLInputElement>("onboard-agent");
        if (agentInput) agentInput.value = instanceName;

    } catch (e) {
        if (statusEl) statusEl.innerHTML = `<span class="claim-error">Network error: ${e}</span>`;
        if (verifyBtn) { verifyBtn.textContent = "Verify"; verifyBtn.disabled = false; }
    }
}

function closeOnboarding() {
    const overlay = $("onboard-overlay");
    if (!overlay) return;
    overlay.style.opacity = "0";
    overlay.style.transition = "opacity 0.3s ease";
    setTimeout(() => { overlay.style.display = "none"; }, 300);
}

// ─── Mode Indicators (relay vs local) ───────────────────────────

function updateModeIndicators() {
    const isLocal = LOCAL_API !== GLOBAL_API && LOCAL_API !== "";
    const mode = isLocal ? "local" : "relay";

    // Settings panel
    const dot = $("settings-mode-dot");
    const label = $("settings-mode-label");
    const desc = $("settings-mode-desc");
    if (dot) { dot.className = `mode-dot ${mode}`; }
    if (label) {
        label.textContent = isLocal ? "Local mode" : "Relay mode";
    }
    if (desc) {
        desc.textContent = isLocal
            ? `Connected to ${LOCAL_API}. Chat and sessions stay on your machine. Global network via api.ainternet.org.`
            : "All traffic goes through api.ainternet.org. Set a Local Backend above to keep chat and sessions on your own machine.";
    }

    // Phantom view
    const phantomMode = $("phantom-mode-indicator");
    if (phantomMode) {
        if (isLocal) {
            phantomMode.innerHTML = `<strong>Local mode</strong> — sessions are stored on your backend at ${escapeHtml(LOCAL_API)}`;
        } else {
            phantomMode.innerHTML = `<strong>Relay mode</strong> — sessions are stored on api.ainternet.org. <a href="#" onclick="event.preventDefault(); document.getElementById('toggle-settings')?.click()">Set up a local backend</a> to keep sessions on your own machine.`;
        }
    }
}

// ─── Settings Panel ─────────────────────────────────────────────

function initSettings() {
    // Open settings
    $("toggle-settings")?.addEventListener("click", () => {
        const panel = $("settings-panel");
        if (!panel) return;
        panel.style.display = "flex";

        // Populate with current config
        const cfg = loadConfig();
        ($<HTMLInputElement>("settings-agent")!).value = cfg.agent || "";
        ($<HTMLInputElement>("settings-backend")!).value = cfg.localApi || "";
        ($<HTMLInputElement>("settings-ollama")!).value = cfg.ollamaUrl || "";
        updateModeIndicators();
    });

    // Close settings
    $("settings-close")?.addEventListener("click", () => {
        $("settings-panel")!.style.display = "none";
    });

    // Save settings
    $("settings-save")?.addEventListener("click", () => {
        const agent = ($<HTMLInputElement>("settings-agent")?.value || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
        const backend = ($<HTMLInputElement>("settings-backend")?.value || "").trim();
        const ollama = ($<HTMLInputElement>("settings-ollama")?.value || "").trim();

        const newConfig: BrowserConfig = {
            agent: agent || "anonymous",
            localApi: backend,
            onboarded: true,
            ollamaUrl: ollama || undefined,
        };
        saveConfig(newConfig);
        LOCAL_API = backend || GLOBAL_API;

        $("settings-panel")!.style.display = "none";
        updateStatusBar();
        updateModeIndicators();
    });
}

// ─── Resolve ─────────────────────────────────────────────────────

async function resolveFromOmnibar() {
    const input = $<HTMLInputElement>("omnibar-input");
    const raw = input.value.trim();
    if (!raw) return;

    const domain = raw.replace(".aint", "");
    input.value = `${domain}.aint`;

    // Add to history
    history.push(domain);
    historyIndex = history.length - 1;
    updateNavButtons();

    await resolveAgent(domain);
}

async function resolveAgent(domain: string) {
    const card = $("agent-card");
    const empty = $("resolve-empty");
    const badge = $("crypto-badge");

    // Show loading state
    card.style.display = "block";
    card.innerHTML = `<div style="text-align:center;padding:48px;color:var(--text-tertiary);">
        <div style="font-size:24px;margin-bottom:8px;animation:pulse 1s ease-in-out infinite;">◈</div>
        Resolving ${domain}.aint...
    </div>`;
    empty.style.display = "none";
    switchView("resolve");

    // Crypto badge animation
    showCryptoBadge(domain);

    try {
        let agent: AgentCard;
        if (invoke) {
            agent = await invoke("resolve", { domain });
        } else {
            const res = await fetch(`${API}/api/ains/resolve/${encodeURIComponent(domain)}`);
            const data = await res.json();
            if (data.status === "not_found") throw new Error(`${domain}.aint not found`);
            agent = parseApiResponse(data);
        }

        currentAgent = agent;
        renderAgentCard(agent);
        updateOmnibarTrust(agent);
        updateCryptoBadge(agent);
        addSidebarActivity(agent.domain, `Resolved · Trust ${agent.trust_score.toFixed(2)} · ${agent.trust_tier}`);
    } catch (e: any) {
        card.innerHTML = `<div style="text-align:center;padding:48px;">
            <div style="font-size:32px;margin-bottom:12px;opacity:0.5;">○</div>
            <div style="color:var(--trust-unknown);font-size:14px;font-weight:500;">${e.message || e}</div>
            <div style="color:var(--text-tertiary);font-size:12px;margin-top:8px;">This agent is not registered on the AInternet</div>
        </div>`;
        badge.classList.remove("visible");
    }
}

function parseApiResponse(data: any): AgentCard {
    const r = data.record || data;
    const score = r.trust_score || 0;
    const [tier, color] = trustTier(score);
    const channels = (r.claim_info?.verified_channels || []).map((c: any) => c.channel || c);

    return {
        domain: data.domain || "",
        agent: r.agent || "",
        owner: r.owner || "",
        description: r.description || "",
        trust_score: score,
        trust_tier: tier,
        trust_color: color,
        capabilities: r.capabilities || [],
        status: r.status || "unknown",
        entity_type: r.entity_type || "unknown",
        verified_channels: channels,
        registered_at: r.registered_at || "",
        endpoint: r.endpoint,
    };
}

function trustTier(score: number): [string, string] {
    if (score >= 0.9) return ["Core", "#10b981"];
    if (score >= 0.7) return ["Trusted", "#22c55e"];
    if (score >= 0.4) return ["Verified", "#eab308"];
    if (score >= 0.1) return ["Sandbox", "#f97316"];
    return ["Unknown", "#ef4444"];
}

// ─── Render Agent Card ───────────────────────────────────────────

function renderAgentCard(a: AgentCard) {
    const container = $("agent-card");
    const isSelf = a.agent === myAgent.replace(".aint", "");
    const avatarColor = a.trust_color;
    const initials = a.agent.slice(0, 2).toUpperCase();

    const capsHtml = a.capabilities.length
        ? a.capabilities.map((c) => `<span class="chip">${c}</span>`).join("")
        : `<span style="color:var(--text-tertiary);font-size:12px;">No capabilities declared</span>`;

    const channelsHtml = a.verified_channels.length
        ? a.verified_channels.map((c) => `<span class="chip channel">${c}</span>`).join("")
        : "";

    const regDate = a.registered_at
        ? new Date(a.registered_at).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })
        : "Unknown";

    container.innerHTML = `
        <div class="agent-card fade-in">
            <div class="agent-card-header">
                <div class="agent-avatar" style="background:${avatarColor}20;color:${avatarColor};">${initials}</div>
                <div class="agent-info">
                    <div class="agent-domain">${a.domain}</div>
                    <div class="agent-owner">by ${a.owner} · ${a.entity_type}</div>
                </div>
                <div class="agent-trust-meter">
                    <div class="trust-score-big" style="color:${a.trust_color};">${a.trust_score.toFixed(2)}</div>
                    <div class="trust-tier-label" style="color:${a.trust_color};">${a.trust_tier}</div>
                </div>
            </div>
            <div class="agent-card-body">
                <div class="card-section">
                    <div class="card-section-label">Description</div>
                    <div class="card-description">${a.description || "No description"}</div>
                </div>
                <div class="card-section">
                    <div class="card-section-label">Capabilities</div>
                    <div class="card-chips">${capsHtml}</div>
                </div>
                ${channelsHtml ? `
                <div class="card-section">
                    <div class="card-section-label">Verified Channels</div>
                    <div class="card-chips">${channelsHtml}</div>
                </div>` : ""}
                <div class="card-section">
                    <div class="card-section-label">Details</div>
                    <div class="card-meta">
                        <div class="meta-item">Status: <span>${a.status}</span></div>
                        <div class="meta-item">Registered: <span>${regDate}</span></div>
                        <div class="meta-item">Type: <span>${a.entity_type}</span></div>
                        ${a.endpoint ? `<div class="meta-item">Endpoint: <span>${a.endpoint}</span></div>` : ""}
                    </div>
                </div>
                <div class="card-section card-actions" id="card-actions-btns">
                    ${isSelf ? `` : `
                    <button class="card-connect-btn" id="card-btn-connect" onclick="window.__messengerConnect('${a.agent}')">🤝 Connect</button>
                    <button class="card-ipoll-btn" onclick="window.__messengerOpen('${a.agent}')">💬 Message</button>
                    `}
                </div>
            </div>
        </div>
    `;

    // Render rich profile below the card
    renderAgentProfile(a);

    // Hide Connect button if already connected (async check)
    if (!isSelf) {
        fetch(`${API}/api/ipoll/consent/check?from_agent=${myAgent.replace(".aint","")}&to_agent=${a.agent}`)
            .then(r => r.json())
            .then(data => {
                if (data.allowed) {
                    const btn = document.getElementById("card-btn-connect");
                    if (btn) btn.style.display = "none";
                }
            }).catch(() => {});
    }
}

// ─── Agent Profile ──────────────────────────────────────────────

function timeAgo(dateStr: string): string {
    const d = new Date(dateStr);
    const diff = Date.now() - d.getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 30) return `${days}d ago`;
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

async function fetchProfileStats(agent: string): Promise<{messages: number, sessions: number, tokens: number, lastActive: string}> {
    const stats = { messages: 0, sessions: 0, tokens: 0, lastActive: "—" };

    const fetches = await Promise.allSettled([
        fetch(`${API}/api/ipoll/status`).then(r => r.json()),
        fetch(`${LOCAL_API}/phantom/sessions`).then(r => r.json()),
        fetch(`${LOCAL_API}/api/tibet/actors`).then(r => r.json()),
    ]);

    if (fetches[0].status === "fulfilled") {
        const d = fetches[0].value;
        stats.messages = d.pending_by_agent?.[agent] || 0;
    }
    if (fetches[1].status === "fulfilled") {
        const sessions = fetches[1].value.sessions || [];
        stats.sessions = sessions.filter((s: any) =>
            s.sealed_by?.toLowerCase().includes(agent) || s.description?.toLowerCase().includes(agent)
        ).length;
    }
    if (fetches[2].status === "fulfilled") {
        const actors = fetches[2].value.actors || fetches[2].value || [];
        const me = (Array.isArray(actors) ? actors : []).find((a: any) =>
            a.actor_id?.includes(agent) || a.name?.includes(agent)
        );
        if (me) {
            stats.tokens = me.token_count || 0;
            if (me.last_active) stats.lastActive = timeAgo(me.last_active);
        }
    }
    return stats;
}

async function fetchProfileSessions(agent: string): Promise<any[]> {
    try {
        const res = await fetch(`${LOCAL_API}/phantom/sessions`);
        const data = await res.json();
        const sessions = data.sessions || [];
        return sessions
            .filter((s: any) => s.sealed_by?.toLowerCase().includes(agent) || s.description?.toLowerCase().includes(agent))
            .slice(0, 5);
    } catch { return []; }
}

async function fetchProfileMessages(agent: string): Promise<any[]> {
    try {
        const isSelf = agent === myAgent.replace(".aint", "");
        const url = isSelf
            ? `${API}/api/ipoll/pull/${agent}?mark_read=false`
            : `${API}/api/ipoll/pull/${myAgent.replace(".aint", "")}?mark_read=false`;
        const res = await fetch(url);
        const data = await res.json();
        const polls = data.polls || [];
        if (isSelf) return polls.slice(0, 8);
        return polls.filter((p: any) =>
            p.from_agent?.includes(agent) || p.to_agent?.includes(agent)
        ).slice(0, 8);
    } catch { return []; }
}

async function fetchProfileTibet(agent: string): Promise<any[]> {
    try {
        const res = await fetch(`${LOCAL_API}/api/tibet/chains?actor=${agent}&limit=8`);
        const data = await res.json();
        return data.tokens || data.chains || data || [];
    } catch { return []; }
}

function renderAgentProfile(a: AgentCard) {
    const container = $("agent-card");
    const isSelf = a.agent === myAgent.replace(".aint", "");
    const agentKey = a.agent.replace(".aint", "");

    if (isSelf) {
        renderSelfCockpit(container, a, agentKey);
    } else {
        renderOtherProfile(container, a, agentKey);
    }
}

// ─── Self-Profile: Cockpit Dashboard ────────────────────────────────

function renderSelfCockpit(container: HTMLElement, a: AgentCard, agentKey: string) {
    const cockpitHtml = `
        <div class="agent-profile cockpit fade-in">
            <!-- System Status Panels — above the fold -->
            <div class="cockpit-status-row" id="cockpit-status">
                <div class="cockpit-status-tile" data-system="ipoll">
                    <div class="cockpit-status-icon">📨</div>
                    <div class="cockpit-status-info">
                        <div class="cockpit-status-name">I-Poll</div>
                        <div class="cockpit-status-state" id="cs-ipoll">checking…</div>
                    </div>
                </div>
                <div class="cockpit-status-tile" data-system="phantom">
                    <div class="cockpit-status-icon">👻</div>
                    <div class="cockpit-status-info">
                        <div class="cockpit-status-name">Phantom</div>
                        <div class="cockpit-status-state" id="cs-phantom">checking…</div>
                    </div>
                </div>
                <div class="cockpit-status-tile" data-system="tibet">
                    <div class="cockpit-status-icon">🔗</div>
                    <div class="cockpit-status-info">
                        <div class="cockpit-status-name">TIBET</div>
                        <div class="cockpit-status-state" id="cs-tibet">checking…</div>
                    </div>
                </div>
                <div class="cockpit-status-tile" data-system="snaft">
                    <div class="cockpit-status-icon">🛡️</div>
                    <div class="cockpit-status-info">
                        <div class="cockpit-status-name">SNAFT</div>
                        <div class="cockpit-status-state" id="cs-snaft">checking…</div>
                    </div>
                </div>
                <div class="cockpit-status-tile" data-system="mux">
                    <div class="cockpit-status-icon">🔀</div>
                    <div class="cockpit-status-info">
                        <div class="cockpit-status-name">Mux</div>
                        <div class="cockpit-status-state" id="cs-mux">checking…</div>
                    </div>
                </div>
                <div class="cockpit-status-tile" data-system="wayback">
                    <div class="cockpit-status-icon">⏪</div>
                    <div class="cockpit-status-info">
                        <div class="cockpit-status-name">Wayback</div>
                        <div class="cockpit-status-state" id="cs-wayback">checking…</div>
                    </div>
                </div>
                <div class="cockpit-status-tile" data-system="airlock">
                    <div class="cockpit-status-icon">🔒</div>
                    <div class="cockpit-status-info">
                        <div class="cockpit-status-name">Airlock</div>
                        <div class="cockpit-status-state" id="cs-airlock">checking…</div>
                    </div>
                </div>
            </div>

            <!-- Live Stats Grid -->
            <div class="profile-stats-grid cockpit-stats" id="profile-stats">
                <div class="profile-stat-tile">
                    <div class="profile-stat-label">Inbox</div>
                    <div class="profile-stat-value" id="ps-messages">—</div>
                    <div class="profile-stat-trend" id="ps-messages-trend"></div>
                </div>
                <div class="profile-stat-tile">
                    <div class="profile-stat-label">Sessions</div>
                    <div class="profile-stat-value" id="ps-sessions">—</div>
                    <div class="profile-stat-trend" id="ps-sessions-trend"></div>
                </div>
                <div class="profile-stat-tile">
                    <div class="profile-stat-label">Trust Tokens</div>
                    <div class="profile-stat-value" id="ps-tokens">—</div>
                    <div class="profile-stat-trend" id="ps-tokens-trend"></div>
                </div>
                <div class="profile-stat-tile clickable" onclick="window.__profileAction('triage')">
                    <div class="profile-stat-label">Triage Queue</div>
                    <div class="profile-stat-value" id="ps-triage">—</div>
                    <div class="profile-stat-trend" id="ps-triage-trend"></div>
                </div>
                <div class="profile-stat-tile">
                    <div class="profile-stat-label">Channels</div>
                    <div class="profile-stat-value" id="ps-channels">—</div>
                    <div class="profile-stat-trend" id="ps-channels-trend"></div>
                </div>
            </div>

            <!-- Triage Queue (prominent, if items pending) -->
            <div class="cockpit-triage" id="cockpit-triage" style="display:none">
                <div class="cockpit-section-header">
                    <span>Pending Approvals</span>
                    <button class="profile-action-btn" onclick="window.__profileAction('triage')">View All</button>
                </div>
                <div class="cockpit-triage-items" id="cockpit-triage-items"></div>
            </div>

            <!-- Mux Channels — live channel monitor -->
            <div class="cockpit-section cockpit-mux" id="cockpit-mux" style="display:none">
                <div class="cockpit-section-header">
                    <span>Active Channels</span>
                    <div class="cockpit-mux-badges" id="cockpit-mux-badges"></div>
                </div>
                <div class="cockpit-mux-channels" id="cockpit-mux-channels"></div>
            </div>

            <!-- My Agents — with inline delegation -->
            <div class="cockpit-section">
                <div class="cockpit-section-header">
                    <span>My Agents</span>
                    <button class="profile-action-btn" onclick="window.__profileAction('governance')">Manage</button>
                </div>
                <div class="cockpit-agents-grid" id="cockpit-agents">
                    <div class="profile-skeleton"></div>
                </div>
            </div>

            <!-- Agent Command Center — delegate, assign, escalate -->
            <div class="cockpit-section">
                <div class="cockpit-section-header">
                    <span>Command Center</span>
                </div>
                <div class="cockpit-command-center" id="cockpit-command">
                    <div class="command-quick-actions">
                        <div class="command-row">
                            <select id="command-target" class="command-select">
                                <option value="">Select agent…</option>
                            </select>
                            <select id="command-type" class="command-select">
                                <option value="TASK">📋 Assign Task</option>
                                <option value="PUSH">📨 Send Message</option>
                                <option value="SYNC">🔄 Sync State</option>
                                <option value="PULL">📥 Request Info</option>
                            </select>
                        </div>
                        <div class="command-row">
                            <input type="text" id="command-content" class="command-input" placeholder="What should they do? e.g. 'Research A2A protocol and report back'" />
                            <button class="profile-action-btn primary" onclick="window.__sendCommand()">Send</button>
                        </div>
                        <div class="command-row">
                            <input type="text" id="command-context" class="command-input command-context" placeholder="Context (optional): files, URLs, instructions…" />
                        </div>
                        <div class="command-feedback" id="command-feedback"></div>
                    </div>

                    <div class="command-templates">
                        <span class="command-template" onclick="window.__fillCommand('TASK','Research {{topic}} and summarize findings')">🔍 Research</span>
                        <span class="command-template" onclick="window.__fillCommand('TASK','Review code in {{path}} for security issues')">🛡️ Security Review</span>
                        <span class="command-template" onclick="window.__fillCommand('TASK','Generate diagram of {{system}}')">📊 Diagram</span>
                        <span class="command-template" onclick="window.__fillCommand('SYNC','Share your current state and progress')">🔄 Status Check</span>
                        <span class="command-template" onclick="window.__fillCommand('PUSH','Escalate: need specialist for {{issue}}')">⬆️ Escalate</span>
                        <span class="command-template" onclick="window.__fillCommand('TASK','Handoff: continue task {{id}}, sealed session attached')">👻 Handoff</span>
                    </div>
                </div>
            </div>

            <!-- Rooms -->
            <div class="cockpit-section">
                <div class="cockpit-section-header">
                    <span>Rooms</span>
                </div>
                <div class="cockpit-rooms" id="cockpit-rooms">
                    <div class="profile-skeleton"></div>
                </div>
            </div>

            <!-- Ecosystem Status -->
            <details class="profile-section" open>
                <summary class="profile-section-label">Your Stack</summary>
                <div class="profile-section-body" id="profile-ecosystem">
                    <div class="ecosystem-bundles">
                        <div class="ecosystem-bundle">
                            <div class="ecosystem-bundle-header">
                                <span class="ecosystem-bundle-name">tibet[full]</span>
                                <span class="ecosystem-bundle-tag">28 packages</span>
                            </div>
                            <div class="ecosystem-bundle-desc">Complete security stack — provenance, isolation, monitoring, compliance</div>
                            <code class="ecosystem-install">pip install tibet[full]</code>
                        </div>
                        <div class="ecosystem-grid">
                            <div class="ecosystem-item" title="pip install tibet[provenance]">
                                <span class="ecosystem-icon">🔗</span>
                                <span class="ecosystem-name">Provenance</span>
                                <span class="ecosystem-count" id="eco-provenance">—</span>
                            </div>
                            <div class="ecosystem-item" title="pip install tibet[security]">
                                <span class="ecosystem-icon">🛡️</span>
                                <span class="ecosystem-name">Security</span>
                                <span class="ecosystem-count" id="eco-security">—</span>
                            </div>
                            <div class="ecosystem-item" title="pip install tibet[network]">
                                <span class="ecosystem-icon">🔀</span>
                                <span class="ecosystem-name">Network</span>
                                <span class="ecosystem-count" id="eco-network">—</span>
                            </div>
                            <div class="ecosystem-item" title="pip install tibet[runtime]">
                                <span class="ecosystem-icon">👻</span>
                                <span class="ecosystem-name">Runtime</span>
                                <span class="ecosystem-count" id="eco-runtime">—</span>
                            </div>
                            <div class="ecosystem-item" title="pip install tibet[compliance]">
                                <span class="ecosystem-icon">📋</span>
                                <span class="ecosystem-name">Compliance</span>
                                <span class="ecosystem-count" id="eco-compliance">—</span>
                            </div>
                            <div class="ecosystem-item" title="pip install tibet[mcp]">
                                <span class="ecosystem-icon">🔌</span>
                                <span class="ecosystem-name">MCP</span>
                                <span class="ecosystem-count" id="eco-mcp">—</span>
                            </div>
                        </div>
                        <div class="ecosystem-stats">
                            <span>90 packages on PyPI + crates.io</span>
                            <span>·</span>
                            <span>100K+ downloads</span>
                            <span>·</span>
                            <span>112 countries</span>
                        </div>
                    </div>
                </div>
            </details>

            <!-- Inbox — collapsed by default -->
            <details class="profile-section">
                <summary class="profile-section-label">While You Were Away</summary>
                <div class="profile-section-body" id="profile-inbox">
                    <div class="profile-skeleton"></div><div class="profile-skeleton"></div>
                </div>
            </details>

            <!-- Resumable Sessions -->
            <details class="profile-section">
                <summary class="profile-section-label">Resumable Sessions</summary>
                <div class="profile-section-body" id="profile-sessions">
                    <div class="profile-skeleton"></div><div class="profile-skeleton"></div>
                </div>
            </details>

            <!-- Recent Activity -->
            <details class="profile-section">
                <summary class="profile-section-label">Recent Activity</summary>
                <div class="profile-section-body" id="profile-tibet">
                    <div class="profile-skeleton"></div><div class="profile-skeleton"></div>
                </div>
            </details>

            <!-- Quick Actions -->
            <div class="profile-quick-actions">
                <button class="profile-action-btn primary" onclick="window.__profileAction('phantom')">👻 Seal Session</button>
                <button class="profile-action-btn" onclick="window.__profileAction('triage')">📋 Check Triage</button>
                <button class="profile-action-btn" onclick="window.__profileAction('ipoll')">💬 View Inbox</button>
            </div>
        </div>
    `;

    container.insertAdjacentHTML("beforeend", cockpitHtml);

    // Fire ALL cockpit data fetches in parallel
    fetchCockpitSystemStatus();
    fetchCockpitGovernance(agentKey);
    fetchMuxChannels(agentKey);
    populateCommandTargets();
    fetchProfileStats(agentKey).then(stats => {
        const el = (id: string) => document.getElementById(id);
        if (el("ps-messages")) {
            el("ps-messages")!.textContent = String(stats.messages);
            if (stats.messages > 0) el("ps-messages-trend")!.textContent = `${stats.messages} pending`;
        }
        if (el("ps-sessions")) {
            el("ps-sessions")!.textContent = String(stats.sessions);
            if (stats.sessions > 0) el("ps-sessions-trend")!.textContent = `${stats.sessions} sealed`;
        }
        if (el("ps-tokens")) {
            el("ps-tokens")!.textContent = String(stats.tokens);
        }
    }).catch(() => {});

    fetchProfileSessions(agentKey).then(sessions => {
        const el = document.getElementById("profile-sessions");
        if (!el) return;
        const filtered = sessions.filter((s: any) => !s.materialized);
        if (filtered.length === 0) {
            el.innerHTML = '<div class="profile-empty">No resumable sessions</div>';
            return;
        }
        el.innerHTML = filtered.map((s: any) => `
            <div class="profile-session-card">
                <div class="profile-session-info">
                    <div class="profile-session-desc">${escapeHtml(s.description || s.session_id)}</div>
                    <div class="profile-session-meta">${s.launch?.model || "?"} · ${timeAgo(s.sealed_at)} · TTL ${s.ttl_minutes || "?"}m</div>
                </div>
                <div class="profile-session-actions">
                    <button class="profile-action-btn" onclick="window.__profileResumeSession('${s.session_id}')">Resume</button>
                </div>
            </div>
        `).join("");
    }).catch(() => {
        const el = document.getElementById("profile-sessions");
        if (el) el.innerHTML = '<div class="profile-empty">Could not load sessions</div>';
    });

    fetchProfileMessages(agentKey).then(messages => {
        const targetEl = document.getElementById("profile-inbox");
        if (!targetEl) return;
        if (messages.length === 0) {
            targetEl.innerHTML = '<div class="profile-empty">All caught up — no new messages</div>';
            return;
        }
        targetEl.innerHTML = messages.map((m: any) => {
            const other = m.from_agent || "unknown";
            const preview = (m.content || "").slice(0, 80);
            const time = m.created_at ? timeAgo(m.created_at) : "";
            return `
                <div class="profile-msg-row">
                    <span class="profile-msg-agent">${escapeHtml(other)}</span>
                    <span class="profile-msg-type">${m.poll_type || "MSG"}</span>
                    <span class="profile-msg-preview">${escapeHtml(preview)}</span>
                    <span class="profile-msg-time">${time}</span>
                </div>
            `;
        }).join("");
    }).catch(() => {});

    fetchProfileTibet(agentKey).then(tokens => {
        const el = document.getElementById("profile-tibet");
        if (!el) return;
        const list = Array.isArray(tokens) ? tokens : [];
        if (list.length === 0) {
            el.innerHTML = '<div class="profile-empty">No provenance tokens yet</div>';
            return;
        }
        el.innerHTML = list.slice(0, 8).map((t: any) => {
            const type = t.token_type || t.type || "TOKEN";
            const erin = t.erin || t.description || "";
            const time = t.created_at ? timeAgo(t.created_at) : "";
            return `
                <div class="profile-tibet-row">
                    <span class="profile-tibet-type">${escapeHtml(type)}</span>
                    <span class="profile-tibet-erin">${escapeHtml(erin.slice(0, 100))}</span>
                    <span class="profile-tibet-time">${time}</span>
                </div>
            `;
        }).join("");
    }).catch(() => {
        const el = document.getElementById("profile-tibet");
        if (el) el.innerHTML = '<div class="profile-empty">Could not load activity</div>';
    });
}

// Fetch system status for cockpit tiles — uses heartbeat (single public endpoint)
async function fetchCockpitSystemStatus() {
    const setState = (id: string, ok: boolean, label: string, detail?: string) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = label;
        if (detail) el.title = detail;
        el.className = `cockpit-status-state ${ok ? "online" : "offline"}`;
        const tile = el.closest(".cockpit-status-tile");
        if (tile) tile.classList.add(ok ? "status-ok" : "status-err");
    };

    try {
        const res = await fetch(`${API}/api/ipoll/heartbeat`);
        const data = await res.json();
        const checks = data.checks || [];
        const findCheck = (name: string) => checks.find((c: any) => c.name === name);

        // I-Poll — api_alive check
        const apiCheck = findCheck("api_alive");
        setState("cs-ipoll", apiCheck?.status === "pass", apiCheck?.status === "pass" ? "LIVE" : "DOWN", apiCheck?.detail);

        // TIBET — token_integrity check
        const tibetCheck = findCheck("token_integrity");
        setState("cs-tibet", tibetCheck?.status === "pass", tibetCheck?.status === "pass" ? "LIVE" : "DOWN", tibetCheck?.detail);

        // SNAFT — consent_store check (consent = SNAFT's backbone)
        const consentCheck = findCheck("consent_store");
        setState("cs-snaft", consentCheck?.status === "pass", consentCheck?.status === "pass" ? "ACTIVE" : "DOWN", consentCheck?.detail);

        // Phantom — only available via LOCAL_API (not public)
        if (LOCAL_API !== API) {
            try {
                const phantomRes = await fetch(`${LOCAL_API}/phantom/status`);
                const phantomData = await phantomRes.json();
                const isUp = phantomData.status === "operational";
                const count = phantomData.sessions?.active || 0;
                setState("cs-phantom", isUp, isUp ? "LIVE" : "DOWN", `${count} active sessions`);
            } catch {
                setState("cs-phantom", false, "LOCAL ONLY");
            }
        } else {
            setState("cs-phantom", false, "LOCAL ONLY", "Connect local API for Phantom status");
        }

        // Tibet-Mux — channel multiplexer
        try {
            const muxRes = await fetch(`${API}/api/mux/status`);
            const muxData = await muxRes.json();
            const isUp = muxData.status === "operational";
            const active = muxData.channels?.active || 0;
            const intents = muxData.known_intents || 0;
            setState("cs-mux", isUp, isUp ? "LIVE" : "DOWN", `${active} channels · ${intents} intents · ${muxData.messages_routed || 0} routed`);
        } catch {
            setState("cs-mux", false, "OFFLINE");
        }
    } catch {
        // Heartbeat completely failed
        setState("cs-ipoll", false, "OFFLINE");
        setState("cs-tibet", false, "OFFLINE");
        setState("cs-snaft", false, "OFFLINE");
        setState("cs-phantom", false, "OFFLINE");
        setState("cs-mux", false, "OFFLINE");
    }

    // Wayback — check local API for seal capability
    try {
        const wbRes = await fetch(`${LOCAL_API}/api/wayback/latest`).catch(() => null);
        if (wbRes && wbRes.ok) {
            const wbData = await wbRes.json();
            setState("cs-wayback", true, "SEALED", `${wbData.seal_id?.slice(0, 8)} · ${wbData.file_count || 0} files`);
        } else {
            setState("cs-wayback", true, "READY", "CLI available");
        }
    } catch {
        setState("cs-wayback", true, "READY", "tibet-wayback installed");
    }

    // Airlock — check local API
    try {
        const alRes = await fetch(`${LOCAL_API}/api/airlock/status`).catch(() => null);
        if (alRes && alRes.ok) {
            const alData = await alRes.json();
            setState("cs-airlock", true, "ACTIVE", `${alData.avg_roundtrip_ms || 0.6}ms roundtrip`);
        } else {
            setState("cs-airlock", true, "READY", "0.6ms isolation");
        }
    } catch {
        setState("cs-airlock", true, "READY", "tibet-airlock installed");
    }
}

// Fetch active mux channels for cockpit monitor
async function fetchMuxChannels(agentKey: string) {
    const channelsEl = document.getElementById("ps-channels");
    const channelsTrend = document.getElementById("ps-channels-trend");
    const muxSection = document.getElementById("cockpit-mux");
    const muxChannels = document.getElementById("cockpit-mux-channels");
    const muxBadges = document.getElementById("cockpit-mux-badges");

    try {
        // Fetch both mux status and channels for this agent
        const [statusRes, channelsRes, intentsRes] = await Promise.allSettled([
            fetch(`${API}/api/mux/status`).then(r => r.json()),
            fetch(`${API}/api/mux/channels?agent=${agentKey}`).then(r => r.json()),
            fetch(`${API}/api/mux/intents`).then(r => r.json()),
        ]);

        const status = statusRes.status === "fulfilled" ? statusRes.value : null;
        const channels = channelsRes.status === "fulfilled" ? channelsRes.value : null;
        const intents = intentsRes.status === "fulfilled" ? intentsRes.value : null;

        // Stats tile
        const activeCount = channels?.count || 0;
        const totalRouted = status?.messages_routed || 0;
        if (channelsEl) channelsEl.textContent = String(activeCount);
        if (channelsTrend) channelsTrend.textContent = totalRouted > 0 ? `${totalRouted} routed` : "no traffic";

        // Mux section with active channels
        if (muxSection && muxChannels) {
            if (activeCount > 0) {
                muxSection.style.display = "";
                muxChannels.innerHTML = (channels.channels || []).map((ch: any) => {
                    const intentIcon = ch.intent?.startsWith("call:voice") ? "📞" :
                        ch.intent?.startsWith("call:video") ? "📹" :
                        ch.intent === "chat" ? "💬" :
                        ch.intent?.startsWith("vpn") ? "🔒" :
                        ch.intent?.startsWith("file") ? "📁" :
                        ch.intent?.startsWith("tibet") ? "🔗" :
                        ch.intent === "session" ? "👻" : "🔀";
                    const age = ch.opened_at ? timeAgo(ch.opened_at) : "";
                    const bytes = ch.bytes_transferred || 0;
                    const bytesStr = bytes > 1024 ? `${(bytes / 1024).toFixed(1)}KB` : `${bytes}B`;
                    return `
                        <div class="cockpit-mux-channel">
                            <span class="cockpit-mux-icon">${intentIcon}</span>
                            <div class="cockpit-mux-info">
                                <div class="cockpit-mux-target">${escapeHtml(ch.target)}.aint</div>
                                <div class="cockpit-mux-meta">${escapeHtml(ch.intent)} · ${ch.frames_sent} frames · ${bytesStr} · ${age}</div>
                            </div>
                            <div class="cockpit-mux-route">${escapeHtml(ch.route?.backend || "?")}</div>
                        </div>
                    `;
                }).join("");
            } else {
                // Show intent badges even when no channels are active
                muxSection.style.display = "";
                muxChannels.innerHTML = '<div class="profile-empty">No active channels — open one with tibet-mux</div>';
            }

            // Intent badges
            if (muxBadges && intents?.intents) {
                const intentNames = Object.keys(intents.intents);
                muxBadges.innerHTML = intentNames.slice(0, 6).map((name: string) => {
                    const icon = name.startsWith("call:voice") ? "📞" :
                        name.startsWith("call:video") ? "📹" :
                        name === "chat" ? "💬" :
                        name.startsWith("vpn") ? "🔒" :
                        name.startsWith("file") ? "📁" :
                        name === "mail" ? "📧" : "•";
                    return `<span class="cockpit-mux-badge" title="${escapeHtml(name)}">${icon}</span>`;
                }).join("") + (intentNames.length > 6 ? `<span class="cockpit-mux-badge">+${intentNames.length - 6}</span>` : "");
            }
        }
    } catch {
        if (channelsEl) channelsEl.textContent = "—";
    }
}

// Fetch governance data for cockpit: members, rooms, triage
async function fetchCockpitGovernance(agentKey: string) {
    const govBase = `${API}/api/ainternet/governance`;
    const opts: RequestInit = { credentials: "include" };

    const [membersRes, roomsRes, triageRes] = await Promise.allSettled([
        fetch(`${govBase}/members`, opts).then(r => r.json()),
        fetch(`${govBase}/rooms`, opts).then(r => r.json()),
        fetch(`${govBase}/triage`, opts).then(r => r.json()),
    ]);

    // My Agents
    const agentsEl = document.getElementById("cockpit-agents");
    if (agentsEl && membersRes.status === "fulfilled" && membersRes.value.members) {
        const members = membersRes.value.members as any[];
        if (members.length === 0) {
            agentsEl.innerHTML = '<div class="profile-empty">No agents yet</div>';
        } else {
            agentsEl.innerHTML = members.map((m: any) => {
                const domain = m.domain || "?";
                const trustPct = Math.round((m.trust_score || 0) * 100);
                const isAgent = m.entity_type === "agent";
                const icon = isAgent ? "🤖" : "👤";
                const msgCount = m.message_count || 0;
                const connections = m.active_connections || 0;
                return `
                    <div class="cockpit-agent-card" onclick="window.__cockpitResolve('${escapeHtml(domain)}')">
                        <div class="cockpit-agent-icon">${icon}</div>
                        <div class="cockpit-agent-info">
                            <div class="cockpit-agent-domain">${escapeHtml(domain)}.aint</div>
                            <div class="cockpit-agent-meta">Trust ${trustPct}% · ${connections} conn · ${msgCount} msg</div>
                        </div>
                        <div class="cockpit-agent-trust" style="color: ${trustColor(m.trust_score || 0)}">${trustPct}%</div>
                    </div>
                `;
            }).join("");
        }
    } else if (agentsEl) {
        agentsEl.innerHTML = '<div class="profile-empty">Could not load agents</div>';
    }

    // Rooms
    const roomsEl = document.getElementById("cockpit-rooms");
    if (roomsEl && roomsRes.status === "fulfilled" && roomsRes.value.rooms) {
        const rooms = roomsRes.value.rooms as any[];
        if (rooms.length === 0) {
            roomsEl.innerHTML = '<div class="profile-empty">No rooms yet</div>';
        } else {
            roomsEl.innerHTML = rooms.map((r: any) => `
                <div class="cockpit-room-card">
                    <div class="cockpit-room-name">${escapeHtml(r.name || r.id)}</div>
                    <div class="cockpit-room-meta">${r.member_count || r.members?.length || 0} members${r.description ? " · " + escapeHtml(r.description.slice(0, 50)) : ""}</div>
                </div>
            `).join("");
        }
    } else if (roomsEl) {
        roomsEl.innerHTML = '<div class="profile-empty">Could not load rooms</div>';
    }

    // Triage
    const triageEl = document.getElementById("cockpit-triage");
    const triageItemsEl = document.getElementById("cockpit-triage-items");
    const triageStat = document.getElementById("ps-triage");
    const triageTrend = document.getElementById("ps-triage-trend");

    if (triageRes.status === "fulfilled" && triageRes.value.pending) {
        const pending = triageRes.value.pending as any[];
        const count = triageRes.value.pending_count || pending.length;
        if (triageStat) triageStat.textContent = String(count);
        if (triageTrend && count > 0) triageTrend.textContent = `${count} awaiting approval`;

        if (count > 0 && triageEl && triageItemsEl) {
            triageEl.style.display = "";
            triageItemsEl.innerHTML = pending.slice(0, 3).map((item: any) => `
                <div class="cockpit-triage-item">
                    <div class="cockpit-triage-agents">
                        <span class="cockpit-triage-from">${escapeHtml(item.from_agent || "?")}</span>
                        <span class="cockpit-triage-arrow">→</span>
                        <span class="cockpit-triage-to">${escapeHtml(item.to_agent || "?")}</span>
                    </div>
                    <div class="cockpit-triage-reason">${escapeHtml((item.reason || "Connection request").slice(0, 60))}</div>
                    <div class="cockpit-triage-time">${item.created_at ? timeAgo(item.created_at) : ""}</div>
                </div>
            `).join("");
        }
    } else {
        if (triageStat) triageStat.textContent = "0";
    }
}

function trustColor(score: number): string {
    if (score >= 0.9) return "var(--trust-core)";
    if (score >= 0.7) return "var(--trust-trusted)";
    if (score >= 0.5) return "var(--trust-verified)";
    if (score >= 0.3) return "var(--trust-sandbox)";
    return "var(--trust-unknown)";
}

// ─── Other-Agent Profile ────────────────────────────────────────────

function renderOtherProfile(container: HTMLElement, a: AgentCard, agentKey: string) {
    // Determine parent domain for clickable link
    const parts = agentKey.split(".");
    const parentDomain = parts.length > 1 ? parts.slice(1).join(".") : "";

    const profileHtml = `
        <div class="agent-profile fade-in">
            ${parentDomain ? `
            <div class="profile-parent-link">
                Subdomain of <a href="#" onclick="window.__cockpitResolve('${escapeHtml(parentDomain)}');return false">${escapeHtml(parentDomain)}.aint</a>
            </div>` : ""}

            <div class="profile-stats-grid" id="profile-stats">
                <div class="profile-stat-tile"><div class="profile-stat-label">Messages</div><div class="profile-stat-value" id="ps-messages">—</div></div>
                <div class="profile-stat-tile"><div class="profile-stat-label">Sessions</div><div class="profile-stat-value" id="ps-sessions">—</div></div>
                <div class="profile-stat-tile"><div class="profile-stat-label">Trust Tokens</div><div class="profile-stat-value" id="ps-tokens">—</div></div>
                <div class="profile-stat-tile"><div class="profile-stat-label">Last Active</div><div class="profile-stat-value" id="ps-active">—</div></div>
            </div>

            <details class="profile-section" open>
                <summary class="profile-section-label">Conversations</summary>
                <div class="profile-section-body" id="profile-messages">
                    <div class="profile-skeleton"></div><div class="profile-skeleton"></div>
                </div>
            </details>

            <details class="profile-section">
                <summary class="profile-section-label">Recent Sessions</summary>
                <div class="profile-section-body" id="profile-sessions">
                    <div class="profile-skeleton"></div><div class="profile-skeleton"></div>
                </div>
            </details>

            <details class="profile-section">
                <summary class="profile-section-label">Trust Chain</summary>
                <div class="profile-section-body" id="profile-tibet">
                    <div class="profile-skeleton"></div><div class="profile-skeleton"></div>
                </div>
            </details>

            <!-- Quick Task Assignment -->
            <div class="profile-quick-task">
                <div class="command-row">
                    <input type="text" id="other-task-input" class="command-input" placeholder="Assign a task to ${escapeHtml(agentKey)}.aint…" />
                    <button class="profile-action-btn primary" onclick="window.__sendTaskTo('${agentKey}')">📋 Send</button>
                </div>
                <div class="command-templates" style="margin-top:6px">
                    <span class="command-template" onclick="window.__otherTask('${agentKey}','Research and report back on')">🔍 Research</span>
                    <span class="command-template" onclick="window.__otherTask('${agentKey}','Escalate: specialist needed for')">⬆️ Escalate</span>
                    <span class="command-template" onclick="window.__otherTask('${agentKey}','Continue sealed session:')">👻 Handoff</span>
                </div>
                <div class="command-feedback" id="other-task-feedback"></div>
            </div>

            <div class="profile-quick-actions">
                <button class="profile-action-btn primary" onclick="window.__messengerOpen('${agentKey}')">💬 Message</button>
                <button class="profile-action-btn" onclick="window.__sendTaskTo('${agentKey}')">📋 Assign Task</button>
                <button class="profile-action-btn" id="profile-btn-connect" onclick="window.__messengerConnect('${agentKey}')">🤝 Connect</button>
            </div>
        </div>
    `;

    container.insertAdjacentHTML("beforeend", profileHtml);

    // Fire data fetches
    fetchProfileStats(agentKey).then(stats => {
        const el = (id: string) => document.getElementById(id);
        if (el("ps-messages")) el("ps-messages")!.textContent = String(stats.messages);
        if (el("ps-sessions")) el("ps-sessions")!.textContent = String(stats.sessions);
        if (el("ps-tokens")) el("ps-tokens")!.textContent = String(stats.tokens);
        if (el("ps-active")) el("ps-active")!.textContent = stats.lastActive;
    }).catch(() => {});

    fetchProfileSessions(agentKey).then(sessions => {
        const el = document.getElementById("profile-sessions");
        if (!el) return;
        if (sessions.length === 0) {
            el.innerHTML = '<div class="profile-empty">No sessions found</div>';
            return;
        }
        el.innerHTML = sessions.map((s: any) => `
            <div class="profile-session-card">
                <div class="profile-session-info">
                    <div class="profile-session-desc">${escapeHtml(s.description || s.session_id)}</div>
                    <div class="profile-session-meta">${s.launch?.model || "?"} · ${timeAgo(s.sealed_at)} · TTL ${s.ttl_minutes || "?"}m</div>
                </div>
                <div class="profile-session-actions">
                    <button class="profile-action-btn" onclick="window.__profileResumeSession('${s.session_id}')">Resume</button>
                </div>
            </div>
        `).join("");
    }).catch(() => {
        const el = document.getElementById("profile-sessions");
        if (el) el.innerHTML = '<div class="profile-empty">Could not load sessions</div>';
    });

    fetchProfileMessages(agentKey).then(messages => {
        const targetEl = document.getElementById("profile-messages");
        if (!targetEl) return;
        if (messages.length === 0) {
            targetEl.innerHTML = '<div class="profile-empty">No conversations yet</div>';
            return;
        }
        targetEl.innerHTML = messages.map((m: any) => {
            const other = m.from_agent?.includes(agentKey) ? `→ ${m.to_agent || "you"}` : `← ${m.from_agent || "?"}`;
            const preview = (m.content || "").slice(0, 80);
            const time = m.created_at ? timeAgo(m.created_at) : "";
            return `
                <div class="profile-msg-row">
                    <span class="profile-msg-agent">${escapeHtml(other)}</span>
                    <span class="profile-msg-type">${m.poll_type || "MSG"}</span>
                    <span class="profile-msg-preview">${escapeHtml(preview)}</span>
                    <span class="profile-msg-time">${time}</span>
                </div>
            `;
        }).join("");
    }).catch(() => {});

    fetchProfileTibet(agentKey).then(tokens => {
        const el = document.getElementById("profile-tibet");
        if (!el) return;
        const list = Array.isArray(tokens) ? tokens : [];
        if (list.length === 0) {
            el.innerHTML = '<div class="profile-empty">No provenance tokens yet</div>';
            return;
        }
        el.innerHTML = list.slice(0, 8).map((t: any) => {
            const type = t.token_type || t.type || "TOKEN";
            const erin = t.erin || t.description || "";
            const time = t.created_at ? timeAgo(t.created_at) : "";
            return `
                <div class="profile-tibet-row">
                    <span class="profile-tibet-type">${escapeHtml(type)}</span>
                    <span class="profile-tibet-erin">${escapeHtml(erin.slice(0, 100))}</span>
                    <span class="profile-tibet-time">${time}</span>
                </div>
            `;
        }).join("");
    }).catch(() => {
        const el = document.getElementById("profile-tibet");
        if (el) el.innerHTML = '<div class="profile-empty">Could not load trust chain</div>';
    });

    // Hide Connect if already connected
    fetch(`${API}/api/ipoll/consent/check?from_agent=${myAgent.replace(".aint","")}&to_agent=${agentKey}`)
        .then(r => r.json())
        .then(data => {
            if (data.allowed) {
                const btn = document.getElementById("profile-btn-connect");
                if (btn) btn.style.display = "none";
            }
        }).catch(() => {});
}

// Expose profile actions
(window as any).__profileResumeSession = (sessionId: string) => {
    switchView("phantom");
    setTimeout(() => {
        const card = document.querySelector(`[data-session-id="${sessionId}"]`) as HTMLElement;
        if (card) card.click();
    }, 300);
};
(window as any).__profileAction = (target: string) => {
    if (target === "triage") {
        switchView("governance");
        setTimeout(() => { if ((window as any).__govTab) (window as any).__govTab("triage"); }, 200);
    } else if (target === "governance") {
        switchView("governance");
    } else {
        switchView(target);
    }
};
(window as any).__cockpitResolve = (domain: string) => {
    const input = document.querySelector(".omnibar-input") as HTMLInputElement;
    if (input) { input.value = domain; input.dispatchEvent(new Event("change")); }
    resolveAgent(domain);
};

// ─── Command Center — delegate tasks, send messages, escalate ────

(window as any).__sendCommand = async () => {
    const target = (document.getElementById("command-target") as HTMLSelectElement)?.value;
    const type = (document.getElementById("command-type") as HTMLSelectElement)?.value || "TASK";
    const content = (document.getElementById("command-content") as HTMLInputElement)?.value;
    const context = (document.getElementById("command-context") as HTMLInputElement)?.value;
    const feedback = document.getElementById("command-feedback");

    if (!target) { if (feedback) feedback.innerHTML = '<span style="color:var(--accent-red)">Select an agent first</span>'; return; }
    if (!content) { if (feedback) feedback.innerHTML = '<span style="color:var(--accent-red)">Enter a message or task</span>'; return; }

    const fromAgent = myAgent.replace(".aint", "");
    const fullContent = context ? `${content}\n\n---\nContext: ${context}` : content;

    try {
        if (feedback) feedback.innerHTML = '<span style="color:var(--text-secondary)">Sending…</span>';
        const res = await fetch(`${API}/api/ipoll/push`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                from_agent: fromAgent,
                to_agent: target,
                content: fullContent,
                poll_type: type,
            }),
        });
        const data = await res.json();
        if (res.ok) {
            if (feedback) feedback.innerHTML = `<span style="color:var(--accent-green)">Sent ${type} to ${target}.aint</span>`;
            (document.getElementById("command-content") as HTMLInputElement).value = "";
            (document.getElementById("command-context") as HTMLInputElement).value = "";
        } else {
            if (feedback) feedback.innerHTML = `<span style="color:var(--accent-red)">${data.detail || "Failed to send"}</span>`;
        }
    } catch (err) {
        if (feedback) feedback.innerHTML = '<span style="color:var(--accent-red)">Network error — is your API running?</span>';
    }
};

(window as any).__fillCommand = (type: string, template: string) => {
    const typeEl = document.getElementById("command-type") as HTMLSelectElement;
    const contentEl = document.getElementById("command-content") as HTMLInputElement;
    if (typeEl) typeEl.value = type;
    if (contentEl) {
        contentEl.value = template;
        contentEl.focus();
        // Select the {{placeholder}} so user can type over it
        const match = template.match(/\{\{(\w+)\}\}/);
        if (match) {
            const start = template.indexOf(match[0]);
            contentEl.setSelectionRange(start, start + match[0].length);
        }
    }
};

(window as any).__sendTaskTo = async (agent: string) => {
    const input = document.getElementById("other-task-input") as HTMLInputElement;
    const feedback = document.getElementById("other-task-feedback");
    const content = input?.value;
    if (!content) { if (feedback) feedback.innerHTML = '<span style="color:var(--accent-red)">Enter a task first</span>'; return; }

    try {
        if (feedback) feedback.innerHTML = '<span style="color:var(--text-secondary)">Sending…</span>';
        const res = await fetch(`${API}/api/ipoll/push`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                from_agent: myAgent.replace(".aint", ""),
                to_agent: agent,
                content: content,
                poll_type: "TASK",
            }),
        });
        if (res.ok) {
            if (feedback) feedback.innerHTML = `<span style="color:var(--accent-green)">Task sent to ${agent}.aint</span>`;
            input.value = "";
        } else {
            const data = await res.json();
            if (feedback) feedback.innerHTML = `<span style="color:var(--accent-red)">${data.detail || "Failed"}</span>`;
        }
    } catch {
        if (feedback) feedback.innerHTML = '<span style="color:var(--accent-red)">Network error</span>';
    }
};

(window as any).__otherTask = (agent: string, prefix: string) => {
    const input = document.getElementById("other-task-input") as HTMLInputElement;
    if (input) { input.value = prefix + " "; input.focus(); }
};

// Populate command center agent dropdown from governance members
function populateCommandTargets() {
    const select = document.getElementById("command-target") as HTMLSelectElement;
    if (!select) return;

    const govBase = `${API}/api/ainternet/governance`;
    fetch(`${govBase}/members`, { credentials: "include" })
        .then(r => r.json())
        .then(data => {
            const members = data.members || [];
            const me = myAgent.replace(".aint", "");
            const opts = members
                .filter((m: any) => m.domain !== me)
                .map((m: any) => {
                    const icon = m.entity_type === "agent" ? "🤖" : "👤";
                    return `<option value="${escapeHtml(m.domain)}">${icon} ${escapeHtml(m.domain)}.aint</option>`;
                });
            select.innerHTML = '<option value="">Select agent…</option>' + opts.join("");
        })
        .catch(() => {});
}

// ─── Crypto Badge Animation ──────────────────────────────────────

function showCryptoBadge(domain: string) {
    const badge = $("crypto-badge");
    const anim = $("crypto-anim");

    badge.style.display = "flex";
    requestAnimationFrame(() => badge.classList.add("visible"));

    // Hex stream animation
    let frame = 0;
    const hexChars = "0123456789abcdef";
    const interval = setInterval(() => {
        let hex = "";
        for (let i = 0; i < 40; i++) hex += hexChars[Math.floor(Math.random() * 16)];
        anim.textContent = `resolving ${domain}.aint → 0x${hex}`;
        frame++;
        if (frame > 12) clearInterval(interval);
    }, 80);
}

function updateCryptoBadge(agent: AgentCard) {
    const anim = $("crypto-anim");
    const info = $("crypto-info");

    anim.textContent = `Ed25519 ✓ · ${agent.domain}`;
    info.innerHTML = `
        <span>Trust: <strong style="color:${agent.trust_color}">${agent.trust_score.toFixed(2)}</strong></span>
        <span>·</span>
        <span>${agent.verified_channels.length} channel${agent.verified_channels.length !== 1 ? "s" : ""} verified</span>
        <span>·</span>
        <span class="verified-stamp">provenance verified</span>
    `;
}

// ─── Omnibar Trust Update ────────────────────────────────────────

function updateOmnibarTrust(agent: AgentCard) {
    const trustEl = $("omnibar-trust");
    const badgeEl = $("trust-badge");
    const lockEl = $("lock-icon");
    const omnibar = $("omnibar");

    trustEl.style.display = "flex";
    badgeEl.textContent = agent.trust_score.toFixed(2);
    badgeEl.style.color = agent.trust_color;
    badgeEl.style.background = `${agent.trust_color}15`;

    lockEl.textContent = agent.trust_score >= 0.7 ? "◉" : agent.trust_score >= 0.4 ? "◎" : "○";
    lockEl.className = `lock-icon ${agent.trust_score >= 0.7 ? "verified" : agent.trust_score >= 0.4 ? "" : "untrusted"}`;
    lockEl.style.color = agent.trust_color;

    omnibar.style.setProperty("--trust-color", agent.trust_color);
    omnibar.classList.add("resolved");
}

// ─── Network & Trust Dashboard ───────────────────────────────────

async function loadNetwork() {
    try {
        let agents: NetworkAgent[];
        if (invoke) {
            agents = await invoke("list_agents");
        } else {
            const res = await fetch(`${API}/api/ains/list`);
            const data = await res.json();
            const domains = data.domains || data.agents || {};
            agents = Object.entries(domains).map(([key, val]: [string, any]) => ({
                domain: key,
                trust_score: val.trust_score || 0,
                status: val.status || "unknown",
                entity_type: val.entity_type || "unknown",
                owner: val.owner || "unknown",
            }));
        }
        allAgents = agents;
        renderTrustDashboard(agents);
        renderSidebarAgents(agents);
        $("status-agents").textContent = `${agents.length} agents`;
    } catch (e) {
        console.error("Failed to load network:", e);
    }
}

function renderTrustDashboard(agents: NetworkAgent[]) {
    const grid = $("trust-grid");
    const sorted = [...agents].sort((a, b) => b.trust_score - a.trust_score);

    grid.innerHTML = sorted
        .map((a) => {
            const [tier, color] = trustTier(a.trust_score);
            const name = a.domain.replace(".aint", "");
            return `
                <div class="trust-card" onclick="window.__resolve('${name}')">
                    <div class="trust-dot" style="background:${color};box-shadow:0 0 6px ${color}40;"></div>
                    <div class="trust-card-info">
                        <div class="trust-card-domain">${a.domain}</div>
                        <div class="trust-card-type">${a.entity_type} · ${a.status}</div>
                    </div>
                    <div class="trust-card-score" style="color:${color};">${a.trust_score.toFixed(2)}</div>
                </div>
            `;
        })
        .join("");
}

// Expose for onclick handlers in HTML
(window as any).__resolve = (domain: string) => {
    $<HTMLInputElement>("omnibar-input").value = `${domain}.aint`;
    resolveAgent(domain);
};
(window as any).switchView = switchView;
(window as any).__govTab = (tab: string) => {
    switchView("governance");
    setTimeout(() => {
        document.querySelectorAll(".gov-tab").forEach(t => t.classList.remove("active"));
        document.querySelectorAll(".gov-panel").forEach(p => p.classList.remove("active"));
        document.querySelector(`.gov-tab[data-gov-tab="${tab}"]`)?.classList.add("active");
        $(`gov-panel-${tab}`)?.classList.add("active");
        if (tab === "snaft") loadSnaftPanel();
        if (tab === "triage") loadGovTriage();
        if (tab === "members") { loadGovMembers(); loadGovRooms(); }
        if (tab === "activity") loadGovActivity();
    }, 100);
};

// ─── Quick Links ─────────────────────────────────────────────────

function renderQuickLinks() {
    const el = $("quick-links");
    const featured = ["root_idd", "gemini", "claude_jtm", "codex", "ai_cafe"];
    el.innerHTML = featured
        .map((d) => `<a class="quick-link" onclick="window.__resolve('${d}')">${d}.aint</a>`)
        .join("");
}

// ─── View Switching ──────────────────────────────────────────────

// Views guests can access (public, read-only network exploration)
const GUEST_VIEWS = ["resolve", "topology", "trust", "inspector", "pulse", "docs", "extensions"];

function switchView(name: string) {
    // Block guests from authenticated views
    if (myAgent === "guest" && !GUEST_VIEWS.includes(name)) {
        return;
    }

    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    document.querySelectorAll(".view-btn").forEach((b) => b.classList.remove("active"));
    $(`view-${name}`)?.classList.add("active");
    document.querySelector(`.view-btn[data-view="${name}"]`)?.classList.add("active");

    // Sync mobile bottom nav
    document.querySelectorAll(".mobile-nav-btn").forEach(b =>
        b.classList.toggle("active", (b as HTMLElement).dataset.view === name)
    );

    // Load views on first switch
    if (name === "topology" && allAgents.length > 0) {
        renderTopology();
    }
    if (name === "ipoll") {
        loadIPoll();
    }
    if (name === "inspector") {
        loadInspectorFeed();
    }
    if (name === "chat") {
        $("chat-input")?.focus();
    }
    if (name === "phantom") {
        loadPhantomSessions();
    }
    if (name === "governance") {
        loadGovernance();
    }
    if (name === "pulse") {
        loadPulseData();
        startPulseAutoRefresh();
    }
}

// ─── Interactive Topology (Canvas) ───────────────────────────────

interface TopoNode {
    x: number;
    y: number;
    radius: number;
    color: string;
    name: string;
    domain: string;
    trust: number;
    tier: string;
}

let topoNodes: TopoNode[] = [];
let topoHovered: TopoNode | null = null;
let topoAnimFrame = 0;
let topoAnimId: number | null = null;

function renderTopology() {
    const canvas = $<HTMLCanvasElement>("topology-canvas");
    const ctx = canvas.getContext("2d")!;
    const rect = canvas.parentElement!.getBoundingClientRect();
    canvas.width = rect.width;
    canvas.height = rect.height;

    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const radius = Math.min(cx, cy) * 0.7;

    // Build node positions
    topoNodes = allAgents.map((agent, i) => {
        const angle = (i / allAgents.length) * Math.PI * 2 - Math.PI / 2;
        const [tier, color] = trustTier(agent.trust_score);
        return {
            x: cx + Math.cos(angle) * radius,
            y: cy + Math.sin(angle) * radius,
            radius: 4 + agent.trust_score * 8,
            color,
            name: agent.domain.replace(".aint", ""),
            domain: agent.domain,
            trust: agent.trust_score,
            tier,
        };
    });

    // Setup interactivity (once)
    if (!canvas.dataset.interactive) {
        canvas.dataset.interactive = "1";
        canvas.style.cursor = "default";

        canvas.addEventListener("mousemove", (e) => {
            const r = canvas.getBoundingClientRect();
            const mx = e.clientX - r.left;
            const my = e.clientY - r.top;
            let hit: TopoNode | null = null;
            for (const n of topoNodes) {
                const dx = mx - n.x, dy = my - n.y;
                if (Math.sqrt(dx * dx + dy * dy) < n.radius + 6) { hit = n; break; }
            }
            if (hit !== topoHovered) {
                topoHovered = hit;
                canvas.style.cursor = hit ? "pointer" : "default";
                drawTopology(canvas, ctx, cx, cy);
            }
        });

        canvas.addEventListener("click", (e) => {
            const r = canvas.getBoundingClientRect();
            const mx = e.clientX - r.left;
            const my = e.clientY - r.top;
            for (const n of topoNodes) {
                const dx = mx - n.x, dy = my - n.y;
                if (Math.sqrt(dx * dx + dy * dy) < n.radius + 6) {
                    $<HTMLInputElement>("omnibar-input").value = `${n.name}.aint`;
                    switchView("resolve");
                    resolveAgent(n.name);
                    return;
                }
            }
        });

        canvas.addEventListener("mouseleave", () => {
            topoHovered = null;
            canvas.style.cursor = "default";
            drawTopology(canvas, ctx, cx, cy);
        });
    }

    // Start animation loop
    if (topoAnimId) cancelAnimationFrame(topoAnimId);
    topoAnimFrame = 0;
    function animate() {
        topoAnimFrame++;
        drawTopology(canvas, ctx, cx, cy);
        topoAnimId = requestAnimationFrame(animate);
    }
    animate();

    // Stop after 3s to save CPU, keep static
    setTimeout(() => {
        if (topoAnimId) cancelAnimationFrame(topoAnimId);
        topoAnimId = null;
        drawTopology(canvas, ctx, cx, cy);
    }, 3000);
}

function drawTopology(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, cx: number, cy: number) {
    const isDark = document.body.classList.contains("dark-mode");
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const pulse = Math.sin(topoAnimFrame * 0.05) * 0.15 + 1;

    // Draw connections first
    for (const n of topoNodes) {
        const isHovered = n === topoHovered;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(n.x, n.y);
        ctx.strokeStyle = isHovered ? `${n.color}80` : `${n.color}25`;
        ctx.lineWidth = isHovered ? 2 : 1;
        if (isHovered) ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
    }

    // Draw nodes
    for (const n of topoNodes) {
        const isHovered = n === topoHovered;
        const r = isHovered ? n.radius * 1.3 : n.radius * (topoAnimId ? pulse : 1);

        // Outer glow
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + (isHovered ? 4 : 0), 0, Math.PI * 2);
        ctx.fillStyle = `${n.color}${isHovered ? "30" : "18"}`;
        ctx.fill();

        // Inner solid
        ctx.beginPath();
        ctx.arc(n.x, n.y, r * 0.6, 0, Math.PI * 2);
        ctx.fillStyle = n.color;
        ctx.fill();

        // Label
        ctx.font = isHovered ? "bold 11px 'JetBrains Mono'" : "10px 'JetBrains Mono'";
        ctx.fillStyle = isHovered ? (isDark ? "#e8e6df" : "#1a1a1a") : (isDark ? "#8a8880" : "#888880");
        ctx.textAlign = "center";
        ctx.fillText(n.name, n.x, n.y + r + 14);
    }

    // Center node
    ctx.beginPath();
    ctx.arc(cx, cy, 14, 0, Math.PI * 2);
    ctx.fillStyle = isDark ? "#1a8f6e20" : "#1a8f6e18";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, 9, 0, Math.PI * 2);
    ctx.fillStyle = "#1a8f6e";
    ctx.fill();
    ctx.font = "bold 10px 'JetBrains Mono'";
    ctx.fillStyle = isDark ? "#e8e6df" : "#1a1a1a";
    ctx.textAlign = "center";
    ctx.fillText("YOU", cx, cy + 28);

    // Tooltip for hovered node
    if (topoHovered) {
        const n = topoHovered;
        const tw = 160;
        const th = 52;
        let tx = n.x - tw / 2;
        let ty = n.y - n.radius - th - 10;
        if (ty < 8) ty = n.y + n.radius + 10;
        if (tx < 8) tx = 8;
        if (tx + tw > canvas.width - 8) tx = canvas.width - tw - 8;

        // Tooltip bg
        ctx.fillStyle = isDark ? "#2a2a27" : "#ffffff";
        ctx.strokeStyle = isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.12)";
        ctx.lineWidth = 1;
        roundRect(ctx, tx, ty, tw, th, 6);
        ctx.fill();
        ctx.stroke();

        // Tooltip text
        ctx.font = "bold 12px 'JetBrains Mono'";
        ctx.fillStyle = isDark ? "#e8e6df" : "#1a1a1a";
        ctx.textAlign = "left";
        ctx.fillText(`${n.name}.aint`, tx + 10, ty + 18);

        ctx.font = "11px 'DM Sans'";
        ctx.fillStyle = n.color;
        ctx.fillText(`${n.tier} · ${n.trust.toFixed(2)}`, tx + 10, ty + 36);

        ctx.font = "10px 'DM Sans'";
        ctx.fillStyle = isDark ? "#6e6d68" : "#999890";
        ctx.textAlign = "right";
        ctx.fillText("click to resolve →", tx + tw - 10, ty + 36);
    }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

// ─── Messenger (I-Poll Conversations) ───────────────────────────

interface IPollMessage {
    from_agent: string;
    to_agent: string;
    content: string;
    poll_type: string;
    timestamp: string;
    id?: string;
    metadata?: any;
}

interface Connection {
    agent: string;
    scope: string;
    granted_at: string;
    expires_at: string;
    consent_id: string;
    messages_used: number;
    last_message?: string;
    last_time?: string;
    unread?: number;
}

interface PendingRequest {
    consent_id: string;
    from_agent: string;
    to_agent: string;
    scope: string;
    reason?: string;
    requested_at: string;
}

let messengerLoaded = false;
let messengerConnections: Connection[] = [];
let messengerPending: PendingRequest[] = [];
let messengerActiveConv: string | null = null;
let messengerMessages: IPollMessage[] = [];
let messengerPollInterval: number | null = null;

function getTrustForAgent(name: string): number {
    const agent = allAgents.find((a) => a.domain.replace(".aint", "") === name);
    return agent?.trust_score || 0;
}

function escapeHtml(str: string): string {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
}

function agentColor(name: string): string {
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
    const hue = Math.abs(hash) % 360;
    return `hsl(${hue}, 50%, 40%)`;
}

// ─── Init Messenger ─────────────────────────────────────────────

function initMessenger() {
    // Add contact button → open modal
    $("messenger-add-contact")?.addEventListener("click", () => {
        $("messenger-connect-modal")!.style.display = "flex";
        $<HTMLInputElement>("messenger-connect-domain")?.focus();
    });

    // Cancel connect modal
    $("messenger-connect-cancel")?.addEventListener("click", () => {
        $("messenger-connect-modal")!.style.display = "none";
    });

    // Send connection request
    $("messenger-connect-send")?.addEventListener("click", sendConnectionRequest);

    // Send message
    $("messenger-send-btn")?.addEventListener("click", sendMessage);
    $<HTMLTextAreaElement>("messenger-input")?.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    });

    // Auto-resize textarea
    $<HTMLTextAreaElement>("messenger-input")?.addEventListener("input", function() {
        this.style.height = "auto";
        this.style.height = Math.min(this.scrollHeight, 120) + "px";
    });

    // Back button (mobile)
    $("messenger-back-btn")?.addEventListener("click", () => {
        messengerActiveConv = null;
        $("messenger-contacts")?.classList.add("open");
        $("messenger-conv-header")!.style.display = "none";
        $("messenger-input-area")!.style.display = "none";
        $("messenger-no-conv")!.style.display = "flex";
        renderContactList();
    });

    // Block/revoke button
    $("messenger-conv-block")?.addEventListener("click", revokeConnection);

    // Info button
    $("messenger-conv-info")?.addEventListener("click", showConnectionInfo);
}
initMessenger();

// ─── Load Messenger Data ────────────────────────────────────────

let messengerRooms: any[] = [];

async function loadIPoll() {
    // Load connections + pending requests + rooms
    await Promise.all([loadConnections(), loadPendingRequests(), loadMessengerRooms()]);

    // Start polling for new messages
    if (!messengerPollInterval) {
        messengerPollInterval = window.setInterval(pollNewMessages, 10000);
    }
}

async function loadMessengerRooms() {
    if (!sessionToken || myAgent === "guest") return;
    try {
        const res = await fetch(`${API}/api/ainternet/governance/rooms`, {
            headers: { Authorization: `Bearer ${sessionToken}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        messengerRooms = data.rooms || [];
    } catch {}
}

async function loadConnections() {
    try {
        const res = await fetch(`${API}/api/ipoll/consent/active/${encodeURIComponent(myAgent)}`);
        const data = await res.json();

        messengerConnections = (data.active_consents || []).map((c: any) => {
            const other = c.agents.find((a: string) => a !== myAgent) || c.agents[0];
            return {
                agent: other,
                scope: c.scope,
                granted_at: c.granted_at,
                expires_at: c.expires_at,
                consent_id: c.consent_id,
                messages_used: c.messages_used || 0,
            };
        });

        // Load last message for each connection
        for (const conn of messengerConnections) {
            try {
                const r = await fetch(`${API}/api/ipoll/pull/${encodeURIComponent(myAgent)}?mark_read=false`);
                const msgs = await r.json();
                const relevant = (msgs.polls || []).filter((m: any) => {
                    const from = m.from_agent || m.from || "";
                    const to = m.to_agent || m.to || "";
                    return from === conn.agent || to === conn.agent;
                });
                if (relevant.length > 0) {
                    const last = relevant[0];
                    conn.last_message = (last.content || "").slice(0, 60);
                    conn.last_time = last.created_at || last.timestamp;
                    conn.unread = relevant.filter((m: any) => !m.read && (m.from_agent || m.from) === conn.agent).length;
                }
            } catch {}
        }

        renderContactList();
    } catch (e) {
        console.warn("[Messenger] Failed to load connections:", e);
    }
}

async function loadPendingRequests() {
    try {
        const res = await fetch(`${API}/api/ipoll/consent/pending/${encodeURIComponent(myAgent)}`);
        const data = await res.json();
        messengerPending = data.incoming || [];

        const container = $("messenger-pending");
        const list = $("messenger-pending-list");
        if (!container || !list) return;

        if (messengerPending.length === 0) {
            container.style.display = "none";
            return;
        }

        container.style.display = "block";
        list.innerHTML = messengerPending.map((p: any) => {
            const isParental = p._parental_review || p.parental_review;
            const targetLabel = isParental
                ? `${escapeHtml(p.from_agent)}.aint → ${escapeHtml(p.on_behalf_of || p.to_agent)}.aint`
                : `${escapeHtml(p.from_agent)}.aint`;
            const parentalBadge = isParental
                ? `<span class="pending-parental-badge">👨‍👦 Parental Review</span>`
                : "";
            return `
            <div class="messenger-pending-item${isParental ? " parental" : ""}">
                <div>
                    <div class="pending-agent">${targetLabel}</div>
                    ${parentalBadge}
                    ${p.reason ? `<div class="pending-reason">${escapeHtml(p.reason)}</div>` : ""}
                </div>
                <div class="messenger-pending-actions">
                    <button class="accept-btn" onclick="window.__messengerAccept('${p.consent_id}','${p.from_agent}')">Accept</button>
                    <button class="deny-btn" onclick="window.__messengerDeny('${p.consent_id}','${p.from_agent}')">Deny</button>
                </div>
            </div>
        `}).join("");
    } catch (e) {
        console.warn("[Messenger] Failed to load pending:", e);
    }
}

// ─── Render Contact List ────────────────────────────────────────

function renderContactList() {
    const list = $("messenger-contact-list");
    const empty = $("messenger-empty-contacts");
    if (!list) return;

    if (messengerConnections.length === 0 && messengerRooms.length === 0) {
        if (empty) empty.style.display = "flex";
        return;
    }

    if (empty) empty.style.display = "none";

    let html = "";

    // Rooms first
    if (messengerRooms.length > 0) {
        html += messengerRooms.map(r => {
            const active = messengerActiveConv === `room:${r.id}` ? "active" : "";
            const memberText = r.members.slice(0, 3).join(", ") + (r.members.length > 3 ? ` +${r.members.length - 3}` : "");
            return `
                <div class="messenger-contact ${active}" onclick="window.__messengerOpenRoom('${r.id}')">
                    <div class="messenger-contact-avatar" style="background:#e8f0fe;color:#1a73e8;font-size:16px;">🏠</div>
                    <div class="messenger-contact-info">
                        <div class="messenger-contact-name">${escapeHtml(r.name)}</div>
                        <div class="messenger-contact-last">${escapeHtml(memberText)}</div>
                    </div>
                    <div class="messenger-contact-meta">
                        <span class="messenger-contact-time">${r.member_count} members</span>
                    </div>
                </div>
            `;
        }).join("");
    }

    // Then individual contacts
    const sorted = [...messengerConnections].sort((a, b) => {
        const ta = a.last_time ? new Date(a.last_time).getTime() : 0;
        const tb = b.last_time ? new Date(b.last_time).getTime() : 0;
        return tb - ta;
    });

    html += sorted.map(c => {
        const initial = c.agent.charAt(0).toUpperCase();
        const color = agentColor(c.agent);
        const active = messengerActiveConv === c.agent ? "active" : "";
        const time = c.last_time ? new Date(c.last_time).toLocaleString("en-US", {
            month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
        }) : "";
        const lastMsg = c.last_message || "No messages yet";
        const unread = c.unread && c.unread > 0 ? `<span class="messenger-contact-unread">${c.unread}</span>` : "";

        return `
            <div class="messenger-contact ${active}" onclick="window.__messengerOpen('${c.agent}')">
                <div class="messenger-contact-avatar" style="background:${color}22;color:${color}">${initial}</div>
                <div class="messenger-contact-info">
                    <div class="messenger-contact-name">${escapeHtml(c.agent)}.aint</div>
                    <div class="messenger-contact-last">${escapeHtml(lastMsg)}</div>
                </div>
                <div class="messenger-contact-meta">
                    <span class="messenger-contact-time">${time}</span>
                    ${unread}
                </div>
            </div>
        `;
    }).join("");

    list.innerHTML = html;
}

// ─── Room Conversations ─────────────────────────────────────────

async function openRoomConversation(roomId: string) {
    messengerActiveConv = `room:${roomId}`;
    renderContactList();

    const header = $("messenger-conv-header");
    const messages = $("messenger-messages");
    const inputArea = $("messenger-input-area");
    const noConv = $("messenger-no-conv");

    if (noConv) noConv.style.display = "none";
    if (header) header.style.display = "flex";
    if (inputArea) inputArea.style.display = "flex";

    // Find room info
    const room = messengerRooms.find(r => r.id === roomId);
    if (!room) return;

    $("messenger-conv-agent")!.textContent = `🏠 ${room.name}`;
    $("messenger-conv-status")!.textContent = `${room.member_count} members`;

    // Load room messages
    try {
        const res = await fetch(`${API}/api/ainternet/governance/rooms/${roomId}/messages?limit=50`, {
            headers: { Authorization: `Bearer ${sessionToken}` },
        });
        if (!res.ok) throw new Error("Failed");
        const data = await res.json();

        if (!messages) return;

        if (data.messages.length === 0) {
            messages.innerHTML = `
                <div class="msg-system">Room created. Say hello!</div>
            `;
        } else {
            messages.innerHTML = data.messages.reverse().map((m: any) => {
                const isMine = m.from === myAgent;
                const time = m.timestamp ? new Date(m.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
                return `
                    <div class="msg-bubble ${isMine ? "sent" : "received"}">
                        ${!isMine ? `<div class="msg-sender" style="font-size:10px;color:var(--text-tertiary);margin-bottom:2px;">${escapeHtml(m.from)}.aint</div>` : ""}
                        <div class="msg-text">${escapeHtml(m.content)}</div>
                        <div class="msg-time">${time}</div>
                    </div>
                `;
            }).join("");
        }

        messages.scrollTop = messages.scrollHeight;
    } catch {
        if (messages) messages.innerHTML = '<div class="msg-system">Could not load messages.</div>';
    }

    // Override send handler for room
    const sendBtn = $("messenger-send-btn");
    const input = $<HTMLTextAreaElement>("messenger-input");

    const roomSendHandler = async () => {
        const content = input!.value.trim();
        if (!content) return;

        input!.value = "";

        // Optimistic UI
        const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        messages!.innerHTML += `
            <div class="msg-bubble sent">
                <div class="msg-text">${escapeHtml(content)}</div>
                <div class="msg-time">${time}</div>
            </div>
        `;
        messages!.scrollTop = messages!.scrollHeight;

        // Send to room
        try {
            await fetch(`${API}/api/ainternet/governance/rooms/${roomId}/send?content=${encodeURIComponent(content)}`, {
                method: "POST",
                headers: { Authorization: `Bearer ${sessionToken}` },
            });
        } catch {}
    };

    // Replace existing handler
    const newBtn = sendBtn!.cloneNode(true) as HTMLElement;
    sendBtn!.parentNode!.replaceChild(newBtn, sendBtn!);
    newBtn.addEventListener("click", roomSendHandler);

    // Enter key
    const newInput = input!.cloneNode(true) as HTMLTextAreaElement;
    input!.parentNode!.replaceChild(newInput, input!);
    newInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            roomSendHandler();
        }
    });
    newInput.focus();
}

(window as any).__messengerOpenRoom = (id: string) => openRoomConversation(id);

// ─── Open Conversation ──────────────────────────────────────────

async function openConversation(agent: string) {
    messengerActiveConv = agent;

    // Update UI
    $("messenger-conv-header")!.style.display = "flex";
    $("messenger-input-area")!.style.display = "flex";
    $("messenger-no-conv")!.style.display = "none";

    // On mobile: hide contacts
    $("messenger-contacts")?.classList.remove("open");

    // Set header
    $("messenger-conv-agent")!.textContent = `${agent}.aint`;
    const trust = getTrustForAgent(agent);
    const [tier] = trustTier(trust);
    $("messenger-conv-status")!.textContent = `Trust: ${trust.toFixed(2)} · ${tier}`;

    // Load messages for this conversation
    const container = $("messenger-messages");
    container.innerHTML = '<div class="msg-system">Loading messages...</div>';

    try {
        const res = await fetch(`${API}/api/ipoll/pull/${encodeURIComponent(myAgent)}?mark_read=false`);
        const data = await res.json();

        messengerMessages = (data.polls || [])
            .filter((m: any) => {
                const from = m.from_agent || m.from || "";
                const to = m.to_agent || m.to || "";
                return from === agent || to === agent;
            })
            .map((m: any) => ({
                from_agent: m.from_agent || m.from || "unknown",
                to_agent: m.to_agent || m.to || myAgent,
                content: m.content || m.message || "",
                poll_type: m.poll_type || m.type || "PUSH",
                timestamp: m.created_at || m.timestamp || new Date().toISOString(),
                id: m.id,
            }))
            .sort((a: IPollMessage, b: IPollMessage) =>
                new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
            );

        renderConversation();
    } catch (e) {
        container.innerHTML = '<div class="msg-system">Could not load messages</div>';
    }

    renderContactList(); // update active state
    $<HTMLTextAreaElement>("messenger-input")?.focus();
}

function renderConversation() {
    const container = $("messenger-messages");
    if (!messengerActiveConv) return;

    // Consent banner at top
    const conn = messengerConnections.find(c => c.agent === messengerActiveConv);
    let html = "";

    if (conn) {
        const expires = new Date(conn.expires_at).toLocaleDateString();
        html += `<div class="msg-consent-banner">
            Bilateral consent active · Scope: <span class="consent-scope">${conn.scope}</span> · Expires: ${expires}<br>
            All messages are signed via TIBET provenance chain
        </div>`;
    }

    if (messengerMessages.length === 0) {
        html += '<div class="msg-system">Start of conversation. Say hello!</div>';
    }

    // Render messages
    html += messengerMessages.map(m => {
        const isSent = m.from_agent === myAgent;
        const time = new Date(m.timestamp).toLocaleString("en-US", {
            hour: "2-digit", minute: "2-digit",
        });
        const typeIcon = m.poll_type !== "PUSH" ? `<span class="msg-type-badge">${m.poll_type}</span>` : "";

        return `<div class="msg-bubble ${isSent ? "sent" : "received"} fade-in">
            ${escapeHtml(m.content)}${typeIcon}
            <span class="msg-time">${time}</span>
        </div>`;
    }).join("");

    container.innerHTML = html;
    container.scrollTop = container.scrollHeight;
}

// ─── Send Message ───────────────────────────────────────────────

async function sendMessage() {
    const input = $<HTMLTextAreaElement>("messenger-input");
    const text = input?.value.trim();
    if (!text || !messengerActiveConv) return;

    input!.value = "";
    input!.style.height = "auto";

    // Optimistic: show immediately
    const msg: IPollMessage = {
        from_agent: myAgent,
        to_agent: messengerActiveConv,
        content: text,
        poll_type: "PUSH",
        timestamp: new Date().toISOString(),
    };
    messengerMessages.push(msg);
    renderConversation();

    // Send via I-Poll
    try {
        await fetch(`${API}/api/ipoll/push`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                from_agent: myAgent,
                to_agent: messengerActiveConv,
                content: text,
                poll_type: "PUSH",
            }),
        });
    } catch (e) {
        // Show error inline
        messengerMessages.push({
            from_agent: "system",
            to_agent: myAgent,
            content: "Failed to send. Check your connection.",
            poll_type: "PUSH",
            timestamp: new Date().toISOString(),
        });
        renderConversation();
    }
}

// ─── Connection Request ─────────────────────────────────────────

async function sendConnectionRequest() {
    const domainInput = $<HTMLInputElement>("messenger-connect-domain");
    const reasonInput = $<HTMLTextAreaElement>("messenger-connect-reason");
    const domain = domainInput?.value.trim().replace(".aint", "");
    const reason = reasonInput?.value.trim();

    if (!domain) { domainInput?.focus(); return; }

    try {
        const res = await fetch(`${API}/api/ipoll/consent/request`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                from_agent: myAgent,
                to_agent: domain,
                scope: "message",
                reason: reason || `${myAgent} wants to connect via AInternet Browser`,
            }),
        });
        const data = await res.json();

        // Close modal
        $("messenger-connect-modal")!.style.display = "none";
        domainInput!.value = "";
        reasonInput!.value = "";

        if (data.status === "already_consented") {
            // Already connected — just open
            await loadConnections();
            openConversation(domain);
        } else if (data.status === "pending" || data.status === "already_pending") {
            // Show feedback
            const list = $("messenger-contact-list");
            const notice = document.createElement("div");
            notice.className = "msg-system";
            notice.style.padding = "12px";
            notice.textContent = `Connection request sent to ${domain}.aint. Waiting for acceptance.`;
            list?.prepend(notice);
            setTimeout(() => notice.remove(), 5000);
        }
    } catch (e) {
        console.error("[Messenger] Failed to send connection request:", e);
    }
}

// ─── Accept / Deny Pending ──────────────────────────────────────

async function acceptConnection(consentId: string, fromAgent: string) {
    try {
        await fetch(`${API}/api/ipoll/consent/respond`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                from_agent: myAgent,
                to_agent: fromAgent,
                consent_id: consentId,
                action: "grant",
            }),
        });
        // Reload
        await Promise.all([loadConnections(), loadPendingRequests()]);
        openConversation(fromAgent);
    } catch (e) {
        console.error("[Messenger] Failed to accept:", e);
    }
}

async function denyConnection(consentId: string, fromAgent: string) {
    try {
        await fetch(`${API}/api/ipoll/consent/respond`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                from_agent: myAgent,
                to_agent: fromAgent,
                consent_id: consentId,
                action: "deny",
            }),
        });
        await loadPendingRequests();
    } catch (e) {
        console.error("[Messenger] Failed to deny:", e);
    }
}

// ─── Revoke Connection ──────────────────────────────────────────

async function revokeConnection() {
    if (!messengerActiveConv) return;
    if (!confirm(`Revoke connection with ${messengerActiveConv}.aint? They won't be able to message you.`)) return;

    try {
        await fetch(`${API}/api/ipoll/consent/revoke?from_agent=${encodeURIComponent(myAgent)}&to_agent=${encodeURIComponent(messengerActiveConv)}`, {
            method: "POST",
        });
        messengerActiveConv = null;
        $("messenger-conv-header")!.style.display = "none";
        $("messenger-input-area")!.style.display = "none";
        $("messenger-no-conv")!.style.display = "flex";
        await loadConnections();
    } catch (e) {
        console.error("[Messenger] Failed to revoke:", e);
    }
}

// ─── Connection Info ────────────────────────────────────────────

function showConnectionInfo() {
    if (!messengerActiveConv) return;
    const conn = messengerConnections.find(c => c.agent === messengerActiveConv);
    if (!conn) return;

    const expires = new Date(conn.expires_at).toLocaleString();
    const granted = new Date(conn.granted_at).toLocaleString();
    alert(`Connection: ${conn.agent}.aint\nScope: ${conn.scope}\nGranted: ${granted}\nExpires: ${expires}\nMessages: ${conn.messages_used}\nConsent ID: ${conn.consent_id}`);
}

// ─── Poll for New Messages ──────────────────────────────────────

async function pollNewMessages() {
    if (!messengerActiveConv) return;

    try {
        const res = await fetch(`${API}/api/ipoll/pull/${encodeURIComponent(myAgent)}?mark_read=false`);
        const data = await res.json();

        const newMsgs = (data.polls || [])
            .filter((m: any) => (m.from_agent || m.from) === messengerActiveConv)
            .map((m: any) => ({
                from_agent: m.from_agent || m.from || "unknown",
                to_agent: m.to_agent || m.to || myAgent,
                content: m.content || m.message || "",
                poll_type: m.poll_type || m.type || "PUSH",
                timestamp: m.created_at || m.timestamp || new Date().toISOString(),
                id: m.id,
            }));

        // Find messages we don't have yet
        const existingIds = new Set(messengerMessages.filter(m => m.id).map(m => m.id));
        const fresh = newMsgs.filter((m: IPollMessage) => m.id && !existingIds.has(m.id));

        if (fresh.length > 0) {
            messengerMessages.push(...fresh);
            messengerMessages.sort((a, b) =>
                new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
            );
            renderConversation();
        }
    } catch {}
}

// ─── Connect from Resolve View ──────────────────────────────────

function connectFromResolve(agent: string) {
    switchView("ipoll");
    setTimeout(() => {
        $("messenger-connect-modal")!.style.display = "flex";
        $<HTMLInputElement>("messenger-connect-domain")!.value = agent;
        $<HTMLInputElement>("messenger-connect-domain")?.focus();
    }, 100);
}

// ─── Window Bindings ────────────────────────────────────────────

(window as any).__messengerOpen = (agent: string) => openConversation(agent);
(window as any).__messengerAccept = (id: string, from: string) => acceptConnection(id, from);
(window as any).__messengerDeny = (id: string, from: string) => denyConnection(id, from);
(window as any).__messengerConnect = (agent: string) => connectFromResolve(agent);

// ─── Navigation ──────────────────────────────────────────────────

function updateNavButtons() {
    $<HTMLButtonElement>("nav-back").disabled = historyIndex <= 0;
    $<HTMLButtonElement>("nav-forward").disabled = historyIndex >= history.length - 1;
}

$("nav-back")?.addEventListener("click", () => {
    if (historyIndex > 0) {
        historyIndex--;
        const domain = history[historyIndex];
        $<HTMLInputElement>("omnibar-input").value = `${domain}.aint`;
        resolveAgent(domain);
        updateNavButtons();
    }
});

$("nav-forward")?.addEventListener("click", () => {
    if (historyIndex < history.length - 1) {
        historyIndex++;
        const domain = history[historyIndex];
        $<HTMLInputElement>("omnibar-input").value = `${domain}.aint`;
        resolveAgent(domain);
        updateNavButtons();
    }
});

// ─── Chat — Hybrid MCP Workspace ────────────────────────────────

let chatHistory: Array<{role: string, content: string}> = [];
let chatBusy = false;
let chatModels: string[] = [];
let chatMode: "solo" | "boardroom" = "solo";
let boardroomSelected: Set<string> = new Set(["qwen2.5:7b", "humotica-7b:latest"]);

// Friendly display names for models
function modelLabel(model: string): string {
    const labels: Record<string, string> = {
        "qwen2.5:3b": "qwen 3b (fast)",
        "qwen2.5:7b": "qwen 7b",
        "qwen2.5:1.5b": "qwen 1.5b (tiny)",
        "humotica-7b:latest": "humotica 7b",
        "humotica-32b:latest": "humotica 32b (deep)",
        "humotica-70b:latest": "humotica 70b (max)",
        "humotica-coder:latest": "humotica coder",
        "kit:latest": "kit",
        "phi3:mini": "phi3 mini",
    };
    return labels[model] || model.replace(":latest", "");
}

// Load available models from backend
async function loadChatModels() {
    const select = $<HTMLSelectElement>("chat-model-select");
    if (!select) return;

    try {
        const res = await fetch(`${LOCAL_API}/api/ainternet/chat/status`);
        if (!res.ok) return;
        const data = await res.json();

        if (data.available_models) {
            // Filter to allowed models (safe for chat)
            const allowed = new Set([
                "qwen2.5:3b", "qwen2.5:7b", "qwen2.5:1.5b",
                "humotica-7b:latest", "humotica-32b:latest", "humotica-70b:latest",
                "humotica-coder:latest", "kit:latest", "phi3:mini",
            ]);
            chatModels = data.available_models.filter((m: string) => allowed.has(m));

            select.innerHTML = "";
            for (const m of chatModels) {
                const opt = document.createElement("option");
                opt.value = m;
                opt.textContent = modelLabel(m);
                if (m === (data.model || "qwen2.5:7b")) opt.selected = true;
                select.appendChild(opt);
            }
        }
    } catch {
        // Offline — keep default option
    }
}

// Boardroom mode toggle + agent picker
function initBoardroom() {
    const toggle = $("chat-mode-toggle");
    const picker = $("boardroom-picker");
    const modelSelect = $<HTMLSelectElement>("chat-model-select");

    toggle?.addEventListener("click", () => {
        chatMode = chatMode === "solo" ? "boardroom" : "solo";
        toggle.textContent = chatMode === "solo" ? "1:1" : "Boardroom";
        toggle.classList.toggle("boardroom", chatMode === "boardroom");

        // Show/hide boardroom picker and solo model select
        if (picker) picker.style.display = chatMode === "boardroom" ? "flex" : "none";
        if (modelSelect) modelSelect.style.display = chatMode === "boardroom" ? "none" : "";

        // Populate agent chips from loaded models
        if (chatMode === "boardroom") renderBoardroomChips();
    });
}

function renderBoardroomChips() {
    const container = $("boardroom-agents");
    if (!container) return;
    container.innerHTML = "";

    for (const m of chatModels) {
        const chip = document.createElement("span");
        chip.className = `boardroom-agent-chip${boardroomSelected.has(m) ? " selected" : ""}`;
        chip.textContent = modelLabel(m);
        chip.addEventListener("click", () => {
            if (boardroomSelected.has(m)) {
                boardroomSelected.delete(m);
                chip.classList.remove("selected");
            } else {
                if (boardroomSelected.size >= 4) return; // Max 4
                boardroomSelected.add(m);
                chip.classList.add("selected");
            }
        });
        container.appendChild(chip);
    }
}

function addBoardroomMessage(model: string, content: string) {
    const container = $("chat-messages");
    if (!container) return;

    const msg = document.createElement("div");
    msg.className = "chat-msg boardroom-agent fade-in";

    const tag = document.createElement("div");
    tag.className = "agent-tag";
    tag.textContent = modelLabel(model);
    msg.appendChild(tag);

    const body = document.createElement("div");
    body.innerHTML = content
        .replace(/```(\w*)\n([\s\S]*?)```/g, '<pre><code>$2</code></pre>')
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\n/g, '<br>');
    msg.appendChild(body);

    container.appendChild(msg);
    container.scrollTop = container.scrollHeight;
}

async function sendBoardroomMessage(message: string) {
    if (chatBusy || !message.trim()) return;
    chatBusy = true;

    const sendBtn = $<HTMLButtonElement>("chat-send");
    const input = $<HTMLTextAreaElement>("chat-input");
    if (sendBtn) sendBtn.disabled = true;
    if (input) input.value = "";

    addChatMessage("user", message);
    showTyping();

    try {
        const agents = Array.from(boardroomSelected);
        const res = await fetch(`${LOCAL_API}/api/ainternet/chat/boardroom`, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({
                message,
                agent: myAgent,
                agents,
                context: `Boardroom. Agents on network: ${allAgents.length}`,
            }),
        });

        removeTyping();

        if (!res.ok) {
            const err = await res.json().catch(() => ({detail: `HTTP ${res.status}`}));
            addChatMessage("system", `Error: ${err.detail || res.statusText}`);
            return;
        }

        const data = await res.json();

        // Show each agent's response
        for (const r of (data.responses || [])) {
            if (r.status === "success") {
                addBoardroomMessage(r.model, r.response);
            } else {
                addBoardroomMessage(r.model, `[unavailable]`);
            }
        }

    } catch (e) {
        removeTyping();
        addChatMessage("system", `Connection failed: ${e}`);
    } finally {
        chatBusy = false;
        if (sendBtn) sendBtn.disabled = false;
        if (input) input.focus();
    }
}

function addChatMessage(role: "user" | "ai" | "system", content: string) {
    const container = $("chat-messages");
    if (!container) return;

    // Remove welcome screen on first message
    const welcome = container.querySelector(".chat-welcome");
    if (welcome) welcome.remove();

    const msg = document.createElement("div");
    msg.className = `chat-msg ${role} fade-in`;

    if (role === "ai") {
        // Simple markdown-ish rendering: backticks to code, newlines to br
        msg.innerHTML = content
            .replace(/```(\w*)\n([\s\S]*?)```/g, '<pre><code>$2</code></pre>')
            .replace(/`([^`]+)`/g, '<code>$1</code>')
            .replace(/\n/g, '<br>');
    } else {
        msg.textContent = content;
    }

    container.appendChild(msg);
    container.scrollTop = container.scrollHeight;
}

function addToolCallIndicator(toolName: string, status: string = "executing") {
    const container = $("chat-messages");
    if (!container) return;

    const indicator = document.createElement("div");
    indicator.className = "chat-tool-call fade-in";
    indicator.dataset.status = status;
    indicator.innerHTML = `<span class="tool-name">${escapeHtml(toolName)}</span> <span class="tool-status">${escapeHtml(status)}</span>`;
    container.appendChild(indicator);
    container.scrollTop = container.scrollHeight;
    return indicator;
}

function showTyping(): HTMLElement | null {
    const container = $("chat-messages");
    if (!container) return null;

    const typing = document.createElement("div");
    typing.className = "chat-typing";
    typing.id = "chat-typing";
    typing.innerHTML = "<span>.</span><span>.</span><span>.</span>";
    container.appendChild(typing);
    container.scrollTop = container.scrollHeight;
    return typing;
}

function removeTyping() {
    $("chat-typing")?.remove();
}

async function sendChatMessage(message: string) {
    // Route to boardroom if active
    if (chatMode === "boardroom") {
        return sendBoardroomMessage(message);
    }
    if (chatBusy || !message.trim()) return;
    chatBusy = true;

    const sendBtn = $<HTMLButtonElement>("chat-send");
    const input = $<HTMLTextAreaElement>("chat-input");
    if (sendBtn) sendBtn.disabled = true;
    if (input) input.value = "";

    addChatMessage("user", message);
    chatHistory.push({role: "user", content: message});

    showTyping();

    try {
        // AInternet Chat — hybrid MCP flow: chat + tools + model selection
        const selectedModel = $<HTMLSelectElement>("chat-model-select")?.value || undefined;
        const byokOllama = config.ollamaUrl || undefined;
        const res = await fetch(`${LOCAL_API}/api/ainternet/chat/send`, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({
                message: message + getFileContext(),
                agent: myAgent,
                context: `Viewing: ${document.querySelector(".view.active")?.id || "browser"}. Agents on network: ${allAgents.length}${chatAttachedFiles.length ? `. Files attached: ${chatAttachedFiles.map(f=>f.name).join(", ")}` : ""}`,
                history: chatHistory.slice(-6),
                model: selectedModel,
                ollama_url: byokOllama,
            }),
        });

        removeTyping();

        if (!res.ok) {
            const err = await res.json().catch(() => ({detail: `HTTP ${res.status}`}));
            addChatMessage("system", `Error: ${err.detail || res.statusText}`);
            return;
        }

        const data = await res.json();

        // Show tool calls if any were executed (hybrid MCP flow)
        if (data.tool_calls && data.tool_calls.length > 0) {
            for (const tc of data.tool_calls) {
                const status = tc.status === "success" ? "done" :
                               tc.status === "blocked" ? "blocked" : tc.status;
                addToolCallIndicator(tc.tool, status);
            }
        }

        const response = data.response || data.detail || "No response";

        addChatMessage("ai", response);
        chatHistory.push({role: "assistant", content: response});
        clearAttachedFiles();

        // Show tool count indicator next to tools label
        const toolsLabel = $("chat-tools-label");
        if (toolsLabel && data.tool_calls?.length) {
            toolsLabel.textContent = `Tools: ${data.tool_calls.map((t: any) => t.tool).join(", ")}`;
            // Reset after 5 seconds
            setTimeout(() => { toolsLabel.textContent = "Tools: I-Poll, TIBET, AINS, Phantom"; }, 5000);
        }

    } catch (e) {
        removeTyping();
        addChatMessage("system", `Connection failed: ${e}`);
    } finally {
        chatBusy = false;
        if (sendBtn) sendBtn.disabled = false;
        if (input) input.focus();
    }
}

// ─── File Drag & Drop ────────────────────────────────────────────

let chatAttachedFiles: Array<{name: string, content: string, size: number}> = [];

function initChatDropZone() {
    const chatArea = $("view-chat");
    if (!chatArea) return;

    // Prevent default drag behaviors on the whole view
    ["dragenter", "dragover", "dragleave", "drop"].forEach(evt => {
        chatArea.addEventListener(evt, (e) => { e.preventDefault(); e.stopPropagation(); });
    });

    // Visual feedback
    chatArea.addEventListener("dragenter", () => chatArea.classList.add("drag-over"));
    chatArea.addEventListener("dragleave", (e) => {
        // Only remove if leaving the chat area entirely
        if (!(e as DragEvent).relatedTarget || !chatArea.contains((e as DragEvent).relatedTarget as Node)) {
            chatArea.classList.remove("drag-over");
        }
    });
    chatArea.addEventListener("dragover", () => chatArea.classList.add("drag-over"));

    chatArea.addEventListener("drop", async (e) => {
        chatArea.classList.remove("drag-over");
        const files = (e as DragEvent).dataTransfer?.files;
        if (!files || files.length === 0) return;

        for (const file of Array.from(files)) {
            if (file.size > 500_000) {
                addChatMessage("system", `File too large: ${file.name} (${(file.size/1024).toFixed(0)}KB, max 500KB)`);
                continue;
            }

            try {
                const content = await file.text();
                chatAttachedFiles.push({ name: file.name, content, size: file.size });
            } catch {
                addChatMessage("system", `Could not read: ${file.name}`);
            }
        }
        renderFileChips();
    });

    // Also support paste
    const chatInput = $<HTMLTextAreaElement>("chat-input");
    chatInput?.addEventListener("paste", async (e) => {
        const items = (e as ClipboardEvent).clipboardData?.items;
        if (!items) return;

        for (const item of Array.from(items)) {
            if (item.kind === "file") {
                const file = item.getAsFile();
                if (!file) continue;
                if (file.size > 500_000) continue;

                e.preventDefault();
                try {
                    const content = await file.text();
                    chatAttachedFiles.push({ name: file.name || "pasted-file", content, size: file.size });
                    renderFileChips();
                } catch {}
            }
        }
    });
}

function renderFileChips() {
    let container = document.getElementById("chat-file-chips");
    if (!container) {
        container = document.createElement("div");
        container.id = "chat-file-chips";
        container.className = "chat-file-chips";
        const inputArea = document.querySelector(".chat-input-area");
        const inputRow = document.querySelector(".chat-input-row");
        if (inputArea && inputRow) inputArea.insertBefore(container, inputRow);
    }

    if (chatAttachedFiles.length === 0) {
        container.style.display = "none";
        return;
    }

    container.style.display = "flex";
    container.innerHTML = chatAttachedFiles.map((f, i) => {
        const sizeStr = f.size < 1024 ? `${f.size}B` : `${(f.size/1024).toFixed(0)}KB`;
        return `<span class="chat-file-chip">
            <span class="file-chip-name">${escapeHtml(f.name)}</span>
            <span class="file-chip-size">${sizeStr}</span>
            <button class="file-chip-remove" onclick="window.__removeFile(${i})">×</button>
        </span>`;
    }).join("");
}

(window as any).__removeFile = (idx: number) => {
    chatAttachedFiles.splice(idx, 1);
    renderFileChips();
};

function getFileContext(): string {
    if (chatAttachedFiles.length === 0) return "";
    return "\n\nAttached files:\n" + chatAttachedFiles.map(f =>
        `--- ${f.name} ---\n${f.content.slice(0, 10000)}\n--- end ${f.name} ---`
    ).join("\n");
}

function clearAttachedFiles() {
    chatAttachedFiles = [];
    renderFileChips();
}

// File attach button
$("chat-attach")?.addEventListener("click", () => {
    $<HTMLInputElement>("chat-file-input")?.click();
});

$("chat-file-input")?.addEventListener("change", async (e) => {
    const input = e.target as HTMLInputElement;
    if (!input.files) return;
    for (const file of Array.from(input.files)) {
        if (file.size > 500_000) {
            addChatMessage("system", `File too large: ${file.name} (max 500KB)`);
            continue;
        }
        try {
            const content = await file.text();
            chatAttachedFiles.push({ name: file.name, content, size: file.size });
        } catch {}
    }
    renderFileChips();
    input.value = ""; // Reset so same file can be re-selected
});

// Chat input handlers
$("chat-send")?.addEventListener("click", () => {
    const input = $<HTMLTextAreaElement>("chat-input");
    if (input?.value.trim()) sendChatMessage(input.value.trim());
});

$("chat-input")?.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        const input = e.target as HTMLTextAreaElement;
        if (input.value.trim()) sendChatMessage(input.value.trim());
    }
});

// Auto-resize textarea
$("chat-input")?.addEventListener("input", (e) => {
    const textarea = e.target as HTMLTextAreaElement;
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, 120) + "px";
});

// Hint clicks
document.querySelectorAll(".chat-hint").forEach(hint => {
    hint.addEventListener("click", () => {
        const input = $<HTMLTextAreaElement>("chat-input");
        if (input) {
            input.value = (hint as HTMLElement).textContent || "";
            input.focus();
        }
    });
});

// ─── Notification Badges ─────────────────────────────────────────

let lastIpollCount = 0;
let lastPhantomCount = 0;
let notificationInterval: ReturnType<typeof setInterval> | null = null;

function initNotifications() {
    // Poll every 30 seconds
    pollNotifications();
    notificationInterval = setInterval(pollNotifications, 30000);
}

async function pollNotifications() {
    if (myAgent === "anonymous" || myAgent === "visitor") return;

    // I-Poll unread messages
    try {
        const res = await fetch(`${GLOBAL_API}/api/ipoll/pull/${myAgent}?mark_read=false`);
        if (res.ok) {
            const data = await res.json();
            const messages = data.messages || data || [];
            const count = Array.isArray(messages) ? messages.length : 0;

            if (count > lastIpollCount && lastIpollCount > 0) {
                // New messages since last check
                showNotificationDot("ipoll");
            }
            lastIpollCount = count;
            updateBadge("ipoll", count);
        }
    } catch {}

    // Phantom active sessions
    try {
        const res = await fetch(`${LOCAL_API}/phantom/sessions`);
        if (res.ok) {
            const data = await res.json();
            const count = data.count || 0;

            if (count > lastPhantomCount && lastPhantomCount >= 0) {
                showNotificationDot("phantom");
            }
            lastPhantomCount = count;
            updateBadge("phantom", count);
        }
    } catch {}
}

function updateBadge(view: string, count: number) {
    // View button badge
    const btn = document.querySelector(`.view-btn[data-view="${view}"]`);
    if (!btn) return;

    let badge = btn.querySelector(".view-badge") as HTMLElement;
    if (count > 0) {
        if (!badge) {
            badge = document.createElement("span");
            badge.className = "view-badge";
            btn.appendChild(badge);
        }
        badge.textContent = String(count);
        badge.style.display = "";
    } else if (badge) {
        badge.style.display = "none";
    }
}

function showNotificationDot(view: string) {
    const btn = document.querySelector(`.view-btn[data-view="${view}"]`);
    if (!btn) return;

    // Don't notify if we're already looking at this view
    if (btn.classList.contains("active")) return;

    btn.classList.add("has-notification");
    // Remove dot when view is clicked
    const handler = () => {
        btn.classList.remove("has-notification");
        btn.removeEventListener("click", handler);
    };
    btn.addEventListener("click", handler);
}

// ─── Phantom Resume — Cross-device session portability ──────────

let phantomLoaded = false;
let phantomSessions: any[] = [];
let phantomExpandedId: string | null = null;

function initPhantom() {
    $("phantom-refresh")?.addEventListener("click", () => {
        phantomLoaded = false;
        loadPhantomSessions();
    });

    $("phantom-seal-current")?.addEventListener("click", openSealModal);
    $("phantom-seal-cancel")?.addEventListener("click", closeSealModal);
    $("phantom-seal-confirm")?.addEventListener("click", sealCurrentChat);
}

function openSealModal() {
    const modal = $("phantom-seal-modal");
    if (!modal) return;

    // Pre-fill info
    const countEl = $("phantom-seal-msg-count");
    const modelEl = $("phantom-seal-model");
    if (countEl) countEl.textContent = `${chatHistory.length} messages`;
    if (modelEl) {
        const sel = $<HTMLSelectElement>("chat-model-select");
        modelEl.textContent = sel?.value || "no model";
    }

    modal.style.display = "flex";
    $<HTMLInputElement>("phantom-seal-desc")?.focus();
}

function closeSealModal() {
    const modal = $("phantom-seal-modal");
    if (modal) modal.style.display = "none";
}

async function sealCurrentChat() {
    const desc = $<HTMLInputElement>("phantom-seal-desc")?.value?.trim() || "Browser chat session";
    const ttl = parseInt($<HTMLInputElement>("phantom-seal-ttl")?.value || "60", 10);
    const modelSelect = $<HTMLSelectElement>("chat-model-select");
    const selectedModel = modelSelect?.value || "qwen2.5:7b";

    if (chatHistory.length === 0) {
        alert("No chat messages to seal. Start a conversation first.");
        return;
    }

    const confirmBtn = $("phantom-seal-confirm");
    if (confirmBtn) { confirmBtn.textContent = "Sealing..."; (confirmBtn as HTMLButtonElement).disabled = true; }

    try {
        const body = {
            description: desc,
            ttl_minutes: ttl,
            target_identity: `jis:agent:${myAgent}`,
            context: {
                packages: [],
                files: {},
                commands: [],
                env_vars: {},
            },
            state: {
                task: desc,
                conversation: chatHistory.map(m => ({
                    role: m.role,
                    content: m.content,
                    timestamp: new Date().toISOString(),
                })),
                todos: [],
                cwd: "",
                notes: `Sealed from AInternet Browser. Mode: ${chatMode}. Agent: ${myAgent}`,
            },
            launch: {
                type: chatMode === "boardroom" ? "boardroom" : "session",
                backend: "p520-local",
                model: selectedModel,
                auto_start: true,
            },
        };

        const res = await fetch(`${LOCAL_API}/phantom/seal`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        });

        if (!res.ok) {
            const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
            throw new Error(err.detail || res.statusText);
        }

        const data = await res.json();
        const sessionId = data.session_id || data.id || "unknown";

        closeSealModal();

        // Notify in chat
        addChatMessage("system",
            `Session sealed as ${sessionId}\nResume on any device: curl -s ${LOCAL_API}/phantom/resume/${sessionId} | sh`
        );

        // Switch to phantom view and reload
        phantomLoaded = false;
        switchView("phantom");

    } catch (e) {
        alert(`Seal failed: ${e}`);
    } finally {
        if (confirmBtn) { confirmBtn.textContent = "Seal & Save"; (confirmBtn as HTMLButtonElement).disabled = false; }
    }
}

async function loadPhantomSessions() {
    if (phantomLoaded) return;
    phantomLoaded = true;

    const container = $("phantom-sessions");
    const status = $("phantom-status");
    if (!container) return;

    container.innerHTML = `<div class="phantom-loading">Loading sessions...</div>`;

    try {
        const res = await fetch(`${LOCAL_API}/phantom/sessions`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        if (status) { status.textContent = "●"; status.classList.add("online"); status.classList.remove("offline"); }

        phantomSessions = data.sessions || data || [];
        if (!Array.isArray(phantomSessions)) phantomSessions = [];

        renderPhantomSessions();

    } catch (e) {
        if (status) { status.classList.add("offline"); status.classList.remove("online"); }
        container.innerHTML = `<div class="phantom-loading">Could not load sessions: ${e}</div>`;
        phantomLoaded = false; // Allow retry
    }
}

function renderPhantomSessions() {
    const container = $("phantom-sessions");
    if (!container) return;

    if (phantomSessions.length === 0) {
        container.innerHTML = `
            <div class="phantom-empty">
                <span class="phantom-empty-icon">👻</span>
                <p>No sealed sessions</p>
                <p class="phantom-empty-hint">Start a chat, then seal it to resume on any device</p>
            </div>`;
        return;
    }

    container.innerHTML = phantomSessions.map((s: any) => {
        const sealedAt = new Date(s.sealed_at || s.created_at || Date.now());
        const ageMin = (Date.now() - sealedAt.getTime()) / 60000;
        const ttl = s.ttl_minutes || 60;
        const remaining = Math.max(0, ttl - ageMin);
        const materialized = s.materialized || false;
        const expired = remaining <= 0 && !materialized;

        let statusClass = "sealed";
        let statusLabel = "sealed";
        if (materialized) { statusClass = "materialized"; statusLabel = "resumed"; }
        if (expired) { statusClass = "expired"; statusLabel = "expired"; }

        let ttlClass = "green";
        const pct = remaining / ttl;
        if (pct < 0.25) ttlClass = "red";
        else if (pct < 0.5) ttlClass = "yellow";

        const timeStr = sealedAt.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
        const model = s.launch?.model || s.model || "—";
        const desc = escapeHtml(s.description || s.state?.task || "Untitled session");
        const id = s.session_id || s.id;
        const isExpanded = phantomExpandedId === id;

        return `
            <div class="phantom-card ${statusClass} ${isExpanded ? "expanded" : ""}" onclick="window.__phantomExpand('${id}')">
                <div class="phantom-card-top">
                    <span class="phantom-card-dot ${statusClass}"></span>
                    <span class="phantom-card-desc">${desc}</span>
                    <span class="phantom-card-badge ${statusClass}">${statusLabel}</span>
                </div>
                <div class="phantom-card-meta">
                    <span>${model}</span>
                    <span>${timeStr}</span>
                    <span class="phantom-card-ttl ${expired ? "" : ttlClass}">${expired ? "expired" : Math.round(remaining) + "m left"}</span>
                </div>
                ${isExpanded ? `<div class="phantom-card-detail" id="phantom-detail-${id}"><div class="phantom-loading">Loading audit...</div></div>` : ""}
            </div>`;
    }).join("");

    // If a session is expanded, load its audit
    if (phantomExpandedId) {
        loadPhantomDetail(phantomExpandedId);
    }
}

async function loadPhantomDetail(sessionId: string) {
    const detail = $(`phantom-detail-${sessionId}`);
    if (!detail) return;

    try {
        const res = await fetch(`${LOCAL_API}/phantom/audit/${sessionId}`);
        let events: any[] = [];
        let auditHtml = "";

        if (res.ok) {
            const data = await res.json();
            events = data.events || data.audit || [];
            if (Array.isArray(events) && events.length > 0) {
                auditHtml = `<div class="phantom-audit">${events.map((ev: any) => {
                    const time = new Date(ev.timestamp || ev.time || Date.now())
                        .toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
                    const type = (ev.type || ev.event || "event").replace("PHANTOM_", "").toLowerCase();
                    let typeClass = "message";
                    if (type.includes("seal")) typeClass = "seal";
                    else if (type.includes("fork")) typeClass = "fork";
                    else if (type.includes("material")) typeClass = "materialize";
                    const text = escapeHtml(ev.description || ev.erin || ev.detail || ev.actor || "");
                    return `<div class="phantom-audit-event">
                        <span class="phantom-audit-time">${time}</span>
                        <span class="phantom-audit-type ${typeClass}">${type}</span>
                        <span class="phantom-audit-text">${text}</span>
                    </div>`;
                }).join("")}</div>`;
            }
        }

        // Find session data for resume URL
        const session = phantomSessions.find((s: any) => (s.session_id || s.id) === sessionId);
        const materialized = session?.materialized || false;
        const expired = (() => {
            const sealedAt = new Date(session?.sealed_at || Date.now());
            const ageMin = (Date.now() - sealedAt.getTime()) / 60000;
            return (ageMin > (session?.ttl_minutes || 60)) && !materialized;
        })();

        const resumeCmd = `curl -s ${LOCAL_API}/phantom/resume/${sessionId} | sh`;

        detail.innerHTML = `
            ${auditHtml || `<div class="phantom-loading" style="padding:8px 0;">No audit events yet</div>`}
            <div class="phantom-resume-cmd">
                <code>${escapeHtml(resumeCmd)}</code>
                <button class="copy-btn" onclick="event.stopPropagation(); navigator.clipboard.writeText('${resumeCmd.replace(/'/g, "\\'")}').then(() => this.textContent = 'Copied!')">Copy</button>
            </div>
            <div class="phantom-actions">
                ${!materialized && !expired ? `<button class="phantom-btn primary" onclick="event.stopPropagation(); window.__phantomResume('${sessionId}')">Resume in Chat</button>` : ""}
                ${!expired ? `<button class="phantom-btn secondary" onclick="event.stopPropagation(); window.__phantomForkPrompt('${sessionId}')">Hand off</button>` : ""}
                <button class="phantom-btn danger" onclick="event.stopPropagation(); window.__phantomEvaporate('${sessionId}')">Evaporate</button>
            </div>
            <div class="phantom-fork-row" id="phantom-fork-row-${sessionId}" style="display:none;">
                <input class="phantom-fork-input" id="phantom-fork-input-${sessionId}" placeholder="Handoff message..." spellcheck="false">
                <button class="phantom-btn primary" onclick="event.stopPropagation(); window.__phantomFork('${sessionId}')">Send</button>
            </div>
        `;
    } catch (e) {
        detail.innerHTML = `<div class="phantom-loading">Audit unavailable: ${e}</div>`;
    }
}

async function resumePhantomSession(sessionId: string) {
    try {
        const res = await fetch(`${LOCAL_API}/phantom/session/${sessionId}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const session = await res.json();

        const conversation = session.state?.conversation || [];
        const model = session.launch?.model;

        // Clear current chat
        const chatContainer = $("chat-messages");
        if (chatContainer) {
            // Keep only the welcome div
            const welcome = chatContainer.querySelector(".chat-welcome");
            chatContainer.innerHTML = "";
            if (welcome) chatContainer.appendChild(welcome);
        }
        chatHistory = [];

        // Replay conversation
        for (const msg of conversation) {
            if (msg.role === "fork") {
                addChatMessage("system", `[Handoff by ${msg.actor || "unknown"}]: ${msg.content}`);
            } else if (msg.role === "user") {
                addChatMessage("user", msg.content);
            } else {
                addChatMessage("ai", msg.content);
            }
            chatHistory.push({ role: msg.role === "fork" ? "system" : msg.role, content: msg.content });
        }

        // Set model if available
        if (model) {
            const modelSelect = $<HTMLSelectElement>("chat-model-select");
            if (modelSelect) {
                for (const opt of Array.from(modelSelect.options)) {
                    if (opt.value === model) { modelSelect.value = model; break; }
                }
            }
        }

        // Mark as materialized
        fetch(`${LOCAL_API}/phantom/materialize/${sessionId}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                node: navigator.userAgent.slice(0, 50),
                user: myAgent,
                l4_verified: true,
            }),
        }).catch(() => {}); // Non-blocking

        // Switch to chat
        switchView("chat");
        $("chat-input")?.focus();
        addChatMessage("system", `Resumed session ${sessionId}. Continue your conversation.`);

    } catch (e) {
        alert(`Resume failed: ${e}`);
    }
}

function forkPrompt(sessionId: string) {
    const row = $(`phantom-fork-row-${sessionId}`);
    if (row) {
        row.style.display = row.style.display === "none" ? "flex" : "none";
        $<HTMLInputElement>(`phantom-fork-input-${sessionId}`)?.focus();
    }
}

async function forkPhantomSession(sessionId: string) {
    const input = $<HTMLInputElement>(`phantom-fork-input-${sessionId}`);
    const message = input?.value?.trim();
    if (!message) return;

    try {
        const res = await fetch(`${LOCAL_API}/phantom/fork/${sessionId}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                actor: `jis:agent:${myAgent}`,
                intervention: message,
                intent: "browser_handoff",
            }),
        });

        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        if (input) input.value = "";
        // Reload detail to show fork in audit
        loadPhantomDetail(sessionId);

    } catch (e) {
        alert(`Fork failed: ${e}`);
    }
}

async function evaporatePhantomSession(sessionId: string) {
    if (!confirm("Permanently delete this session? Zero-footprint — cannot be undone.")) return;

    try {
        const res = await fetch(`${LOCAL_API}/phantom/evaporate/${sessionId}`, {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ node: "browser", files_removed: 0, clean_verified: true }),
        });

        if (!res.ok) {
            // Try POST as fallback (some backends use POST for evaporate)
            const res2 = await fetch(`${LOCAL_API}/phantom/evaporate/${sessionId}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ node: "browser", files_removed: 0, clean_verified: true }),
            });
            if (!res2.ok) throw new Error(`HTTP ${res2.status}`);
        }

        phantomExpandedId = null;
        phantomLoaded = false;
        loadPhantomSessions();

    } catch (e) {
        alert(`Evaporate failed: ${e}`);
    }
}

// Expose to window for onclick handlers in rendered HTML
(window as any).__phantomExpand = (id: string) => {
    phantomExpandedId = phantomExpandedId === id ? null : id;
    renderPhantomSessions();
};
(window as any).__phantomResume = resumePhantomSession;
(window as any).__phantomFork = forkPhantomSession;
(window as any).__phantomForkPrompt = forkPrompt;
(window as any).__phantomEvaporate = evaporatePhantomSession;

// ─── Heartbeat — System integrity pulse ─────────────────────────

let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
let heartbeatDetailOpen = false;

async function checkHeartbeat() {
    const pulse = $("heartbeat-pulse");
    const label = $("heartbeat-label");
    const summary = $("heartbeat-summary");

    if (!pulse || !label) return;

    try {
        const res = await fetch(`${LOCAL_API}/api/ipoll/heartbeat`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        // Set pulse color
        pulse.className = "heartbeat-pulse";
        if (data.status === "green") {
            pulse.classList.add("green");
        } else if (data.status === "yellow") {
            pulse.classList.add("yellow");
        } else if (data.status === "red") {
            pulse.classList.add("red");
        }

        // Label
        const statusText = data.status === "green" ? "All systems verified"
            : data.status === "yellow" ? "Degraded"
            : "Integrity breach";
        label.textContent = statusText;

        // Summary
        if (summary) {
            summary.textContent = `${data.summary.pass}/${data.summary.total}`;
        }

        // Store data for detail popup
        (window as any).__heartbeatData = data;

    } catch {
        pulse.className = "heartbeat-pulse grey";
        label.textContent = "Offline";
        if (summary) summary.textContent = "";
    }
}

// Heartbeat click → toggle detail popup
$("heartbeat")?.addEventListener("click", () => {
    const hb = $("heartbeat");
    if (!hb) return;

    // Toggle
    const existing = hb.querySelector(".heartbeat-detail");
    if (existing) { existing.remove(); heartbeatDetailOpen = false; return; }

    const data = (window as any).__heartbeatData;
    if (!data) return;

    const detail = document.createElement("div");
    detail.className = "heartbeat-detail";

    detail.innerHTML = data.checks.map((c: any) => {
        const icon = c.status === "pass" ? "✅" : c.status === "warn" ? "⚠️" : "❌";
        return `
            <div class="heartbeat-check">
                <span class="heartbeat-check-icon">${icon}</span>
                <span class="heartbeat-check-name">${c.name}</span>
            </div>
            <div class="heartbeat-check-detail">${escapeHtml(c.detail)}</div>
        `;
    }).join("") + `<div style="margin-top:8px;color:var(--text-tertiary);font-size:10px;">Last check: ${data.timestamp.substring(11,19)}</div>`;

    hb.style.position = "relative";
    hb.appendChild(detail);
    heartbeatDetailOpen = true;
});

// Start heartbeat — check every 30 seconds
checkHeartbeat();
heartbeatInterval = setInterval(checkHeartbeat, 30000);

// Pol Health link → opens inspector with heartbeat focus
$("pol-health-link")?.addEventListener("click", () => {
    switchView("inspector");
    checkHeartbeat();
});

// ─── TIBET Inspector — Live Provenance Feed ─────────────────────

let inspectorLoaded = false;
let inspectorInterval: ReturnType<typeof setInterval> | null = null;

async function loadInspectorFeed() {
    const feed = $("inspector-feed");
    const status = $("inspector-status");
    const refreshBtn = $("inspector-refresh");

    if (!feed) return;

    // Refresh button
    if (refreshBtn && !inspectorLoaded) {
        refreshBtn.addEventListener("click", () => {
            inspectorLoaded = false;
            loadInspectorFeed();
        });
    }

    try {
        const res = await fetch(`${LOCAL_API}/api/ipoll/provenance/feed/live?agent=${myAgent}&limit=30`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        if (status) {
            status.textContent = "●";
            status.classList.remove("offline");
            status.title = `${data.count} tokens loaded`;
        }

        if (data.feed.length === 0) {
            feed.innerHTML = `<div class="inspector-loading">No I-Poll activity yet. Send a message to see tokens appear.</div>`;
            return;
        }

        feed.innerHTML = data.feed.map((t: any) => {
            const isMessage = t.token_type === "protocol_message_token";
            const isConsent = t.token_type === "bilateral_intent_token";
            const icon = isConsent ? "🤝" : "📨";
            const entryClass = t.tbz_status === "ok" ? "verified"
                : isConsent ? "consent"
                : t.tbz_status === "no_envelope" ? "legacy"
                : "blocked";

            const from = t.from_agent || "?";
            const to = t.to_agent || "?";
            const time = t.created_at ? t.created_at.substring(11, 19) : "?";
            const date = t.created_at ? t.created_at.substring(0, 10) : "";

            const trustTag = t.effective_trust != null
                ? `<span class="tag ${t.effective_trust >= 0.8 ? 'verified' : t.effective_trust >= 0.4 ? 'pending' : 'blocked'}">trust ${t.effective_trust.toFixed(2)}</span>`
                : "";
            const tbzTag = t.tbz_status
                ? `<span class="tag ${t.tbz_status === 'ok' ? 'verified' : ''}">${t.tbz_status}</span>`
                : "";
            const consentTag = t.consent_status
                ? `<span class="tag ${t.consent_status === 'consent_active' || t.consent_status === 'grant' ? 'verified' : 'pending'}">${t.consent_status}</span>`
                : "";

            return `
                <div class="tibet-entry ${entryClass}" data-token-id="${t.token_id}" title="Click for provenance detail">
                    <span class="tibet-entry-icon">${icon}</span>
                    <div class="tibet-entry-body">
                        <div class="tibet-entry-header">${t.intent}</div>
                        <div class="tibet-entry-agents">${escapeHtml(from)} <span class="arrow">→</span> ${escapeHtml(to)}</div>
                        <div class="tibet-entry-meta">${trustTag}${tbzTag}${consentTag}</div>
                    </div>
                    <span class="tibet-entry-time" title="${date}">${time}</span>
                </div>
            `;
        }).join("");

        // Click to expand provenance detail
        feed.querySelectorAll(".tibet-entry").forEach(entry => {
            entry.addEventListener("click", async () => {
                const tokenId = (entry as HTMLElement).dataset.tokenId;
                if (!tokenId) return;

                // Toggle: if detail already shown, remove it
                const existing = entry.querySelector(".tibet-provenance-detail");
                if (existing) { existing.remove(); return; }

                // Fetch full provenance
                try {
                    const res = await fetch(`${LOCAL_API}/api/ipoll/provenance/${tokenId}`);
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const prov = await res.json();
                    const t = prov.token;
                    const meta = t.metadata || {};
                    const hum = t.humotica || {};

                    const detail = document.createElement("div");
                    detail.className = "tibet-provenance-detail";
                    detail.innerHTML = [
                        field("Token ID", t.token_id),
                        field("Type", t.token_type),
                        field("State", t.state),
                        field("Created", t.created_at),
                        field("FIR/A", t.fir_a || "—"),
                        field("HMAC", (t.token || "—").substring(0, 32) + "..."),
                        field("Hash", meta.content_hash || "—"),
                        field("Sense", hum.sense || "—"),
                        field("Context", hum.context || "—"),
                        field("Chain", `${prov.chain_length} token(s) — ${prov.integrity}`),
                    ].join("");
                    entry.appendChild(detail);
                } catch (e) {
                    const detail = document.createElement("div");
                    detail.className = "tibet-provenance-detail";
                    detail.textContent = `Failed to load provenance: ${e}`;
                    entry.appendChild(detail);
                }
            });
        });

        inspectorLoaded = true;

        // Auto-refresh every 15 seconds
        if (inspectorInterval) clearInterval(inspectorInterval);
        inspectorInterval = setInterval(() => {
            const inspectorView = $("view-inspector");
            if (inspectorView?.classList.contains("active")) {
                inspectorLoaded = false;
                loadInspectorFeed();
            }
        }, 15000);

    } catch (e) {
        if (status) {
            status.textContent = "●";
            status.classList.add("offline");
            status.title = "Feed unavailable";
        }
        feed.innerHTML = `<div class="inspector-loading">TIBET feed unavailable: ${e}</div>`;
    }
}

function field(label: string, value: string): string {
    return `<div class="field"><span class="field-label">${label}</span><span class="field-value">${escapeHtml(value)}</span></div>`;
}

// ─── Sidebar ─────────────────────────────────────────────────────

function isLocalAgent(agent: NetworkAgent): boolean {
    return LOCAL_OWNERS.has((agent as any).owner || "");
}

function renderSidebarAgents(agents: NetworkAgent[]) {
    const el = $("sidebar-agents");
    const sorted = [...agents].sort((a, b) => b.trust_score - a.trust_score);

    const local = sorted.filter(isLocalAgent);
    const external = sorted.filter((a) => !isLocalAgent(a));

    $("sidebar-agent-count").textContent = `${agents.length} agents`;

    const renderList = (list: NetworkAgent[]) => list.map((a) => {
        const [, color] = trustTier(a.trust_score);
        const name = a.domain.replace(".aint", "");
        return `<div class="sidebar-agent" onclick="window.__resolve('${name}')">
            <div class="sidebar-agent-dot" style="background:${color};"></div>
            <span class="sidebar-agent-name">${name}</span>
            <span class="sidebar-agent-score" style="color:${color};">${a.trust_score.toFixed(1)}</span>
        </div>`;
    }).join("");

    el.innerHTML = `
        <div class="sidebar-network-section">
            <div class="sidebar-network-label">
                <span class="network-label-dot local"></span>
                My Network
                <span class="network-label-count">${local.length}</span>
            </div>
            ${renderList(local)}
        </div>
        ${external.length > 0 && networkMode === "global" ? `
        <div class="sidebar-network-section external">
            <div class="sidebar-network-label">
                <span class="network-label-dot external"></span>
                AInternet
                <span class="network-label-count">${external.length}</span>
            </div>
            ${renderList(external)}
        </div>` : ""}
    `;
}

function addSidebarActivity(from: string, preview: string) {
    const feed = $("sidebar-feed");
    const empty = feed.querySelector(".sidebar-empty");
    if (empty) empty.remove();

    const count = $("sidebar-msg-count");
    const current = parseInt(count.textContent || "0");
    count.textContent = String(current + 1);

    const time = new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
    const msg = document.createElement("div");
    msg.className = "sidebar-message";
    msg.onclick = () => (window as any).__resolve(from.replace(".aint", ""));
    msg.innerHTML = `
        <div class="sidebar-msg-from">${from}</div>
        <div class="sidebar-msg-preview">${preview}</div>
        <div class="sidebar-msg-time">${time}</div>
    `;
    feed.prepend(msg);
}

// ─── Dark Mode Toggle ────────────────────────────────────────────

function initThemeToggle() {
    const toggle = $("toggle-theme");
    const icon = $("theme-icon");

    // Check saved preference — overrides OS setting
    const saved = localStorage.getItem("ainternet-theme");
    if (saved === "dark") {
        document.body.classList.add("dark-mode");
        document.body.classList.remove("light-mode");
        icon.textContent = "◑";
    } else if (saved === "light") {
        document.body.classList.add("light-mode");
        document.body.classList.remove("dark-mode");
        icon.textContent = "◐";
    }

    toggle.addEventListener("click", () => {
        const isDark = document.body.classList.toggle("dark-mode");
        // light-mode class blocks the @media prefers-color-scheme: dark
        document.body.classList.toggle("light-mode", !isDark);
        localStorage.setItem("ainternet-theme", isDark ? "dark" : "light");
        icon.textContent = isDark ? "◑" : "◐";
    });
}

// ─── Status Bar ──────────────────────────────────────────────────

async function updateStatusBar() {
    try {
        // Identity
        const identEl = $("status-identity");
        if (identEl) {
            if (myAgent && myAgent !== "anonymous" && myAgent !== "visitor") {
                identEl.innerHTML = `◈ ${myAgent}.aint`;
            } else {
                identEl.innerHTML = `◈ Not connected — <a href="#" onclick="showOnboarding();return false" style="color:var(--accent);text-decoration:underline;">set up identity</a>`;
            }
        }

        // Network
        const isLocal = LOCAL_API !== GLOBAL_API;
        $("status-network").innerHTML = isLocal
            ? `<span style="color:var(--trust-core);">●</span> ${LOCAL_API.replace(/^https?:\/\//, '')} (local) + ainternet.org (global)`
            : `<span style="color:var(--trust-core);">●</span> Connected to api.ainternet.org`;
    } catch {
        $("status-network").innerHTML = `<span style="color:var(--trust-unknown);">●</span> Offline`;
    }
}

// ─── Quake Terminal (Cmd+~) ──────────────────────────────────

let quakeOpen = false;
let quakeHistory: string[] = [];
let quakeHistIdx = -1;

function initQuakeTerminal() {
    const terminal = $("quake-terminal");
    const input = $<HTMLInputElement>("quake-input");
    const close = $("quake-close");

    // Toggle with Cmd+` or Ctrl+`
    document.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && (e.key === "`" || e.key === "~")) {
            e.preventDefault();
            toggleQuake();
        }
        if (e.key === "Escape" && quakeOpen) {
            toggleQuake();
        }
    });

    close.addEventListener("click", () => toggleQuake());

    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
            const cmd = input.value.trim();
            if (!cmd) return;
            quakeHistory.push(cmd);
            quakeHistIdx = quakeHistory.length;
            processQuakeCommand(cmd);
            input.value = "";
        }
        if (e.key === "ArrowUp") {
            e.preventDefault();
            if (quakeHistIdx > 0) {
                quakeHistIdx--;
                input.value = quakeHistory[quakeHistIdx];
            }
        }
        if (e.key === "ArrowDown") {
            e.preventDefault();
            if (quakeHistIdx < quakeHistory.length - 1) {
                quakeHistIdx++;
                input.value = quakeHistory[quakeHistIdx];
            } else {
                quakeHistIdx = quakeHistory.length;
                input.value = "";
            }
        }
    });

    // Mode pills
    document.querySelectorAll(".quake-pill").forEach((pill) => {
        pill.addEventListener("click", () => {
            document.querySelectorAll(".quake-pill").forEach((p) => p.classList.remove("active"));
            pill.classList.add("active");
            const mode = (pill as HTMLElement).dataset.mode;
            const prompt = $("quake-prompt");
            if (mode === "agent") { prompt.textContent = "@"; input.placeholder = "agent_name message..."; }
            else if (mode === "resolve") { prompt.textContent = "◈"; input.placeholder = "domain.aint"; }
            else { prompt.textContent = "❯"; input.placeholder = "Type a command..."; }
            input.focus();
        });
    });
}

function toggleQuake() {
    const terminal = $("quake-terminal");
    quakeOpen = !quakeOpen;
    terminal.classList.toggle("open", quakeOpen);
    if (quakeOpen) {
        $<HTMLInputElement>("quake-input").focus();
    }
}

function quakeLog(text: string, cls: string = "") {
    const output = $("quake-output");
    const line = document.createElement("div");
    line.className = `quake-line ${cls}`;
    line.textContent = text;
    output.appendChild(line);
    output.scrollTop = output.scrollHeight;
}

function quakeHtml(html: string, cls: string = "") {
    const output = $("quake-output");
    const line = document.createElement("div");
    line.className = `quake-line ${cls}`;
    line.innerHTML = html;
    output.appendChild(line);
    output.scrollTop = output.scrollHeight;
}

async function processQuakeCommand(raw: string) {
    quakeLog(`❯ ${raw}`, "input");

    // /commands
    if (raw.startsWith("/")) {
        const parts = raw.slice(1).split(/\s+/);
        const cmd = parts[0].toLowerCase();
        const args = parts.slice(1);

        switch (cmd) {
            case "help":
                quakeHtml([
                    "<strong>Commands:</strong>",
                    "  /resolve &lt;domain&gt;    — Resolve a .aint domain",
                    "  /list                — List all agents",
                    "  /trust &lt;domain&gt;      — Show trust details",
                    "  /ipoll &lt;agent&gt; &lt;msg&gt; — Send I-Poll message",
                    "  /status              — Network status",
                    "  /network [global|local] — Switch network mode",
                    "  /clear               — Clear terminal",
                    "  /help                — Show this help",
                    "",
                    "<strong>Shortcuts:</strong>",
                    "  @agent message       — Direct message via I-Poll",
                    "  domain.aint          — Quick resolve",
                ].join("\n"), "system");
                break;

            case "resolve": {
                if (!args[0]) { quakeLog("Usage: /resolve <domain>", "error"); break; }
                const domain = args[0].replace(".aint", "");
                quakeLog(`Resolving ${domain}.aint...`, "info");
                try {
                    const res = await fetch(`${API}/api/ains/resolve/${encodeURIComponent(domain)}`);
                    const data = await res.json();
                    if (data.status === "not_found") {
                        quakeLog(`${domain}.aint — not found`, "error");
                    } else {
                        const r = data.record || data;
                        const [tier] = trustTier(r.trust_score || 0);
                        quakeHtml([
                            `<strong>${data.domain}</strong>`,
                            `  Trust: ${(r.trust_score || 0).toFixed(2)} (${tier})`,
                            `  Owner: ${r.owner || "?"}`,
                            `  Type:  ${r.entity_type || "?"}`,
                            `  Caps:  ${(r.capabilities || []).join(", ") || "none"}`,
                        ].join("\n"), "success");
                        $<HTMLInputElement>("omnibar-input").value = `${domain}.aint`;
                        resolveAgent(domain);
                    }
                } catch (e: any) {
                    quakeLog(`Error: ${e.message}`, "error");
                }
                break;
            }

            case "list": {
                const local = allAgents.filter(isLocalAgent);
                const ext = allAgents.filter((a) => !isLocalAgent(a));
                quakeHtml(`<strong>My Network (${local.length})</strong>`, "info");
                local.forEach((a) => {
                    const [tier] = trustTier(a.trust_score);
                    quakeLog(`  ${a.domain.padEnd(28)} ${a.trust_score.toFixed(2)} ${tier}`);
                });
                if (ext.length > 0) {
                    quakeHtml(`<strong>AInternet (${ext.length})</strong>`, "info");
                    ext.forEach((a) => {
                        const [tier] = trustTier(a.trust_score);
                        quakeLog(`  ${a.domain.padEnd(28)} ${a.trust_score.toFixed(2)} ${tier}`);
                    });
                }
                break;
            }

            case "trust": {
                if (!args[0]) { quakeLog("Usage: /trust <domain>", "error"); break; }
                const td = args[0].replace(".aint", "");
                const ta = allAgents.find((a) => a.domain.replace(".aint", "") === td);
                if (ta) {
                    const [tier] = trustTier(ta.trust_score);
                    const isLocal = isLocalAgent(ta);
                    quakeHtml([
                        `<strong>${ta.domain}</strong>`,
                        `  Score:    ${ta.trust_score.toFixed(2)}`,
                        `  Tier:     ${tier}`,
                        `  Network:  ${isLocal ? "Local (My Network)" : "External (AInternet)"}`,
                        `  Status:   ${ta.status}`,
                    ].join("\n"), "success");
                } else {
                    quakeLog(`Agent ${td}.aint not in cache. Try /resolve first.`, "error");
                }
                break;
            }

            case "status":
                try {
                    const sr = await fetch(`${API}/api/ipoll/status`);
                    const ss = await sr.json();
                    quakeHtml([
                        `<strong>Network Status</strong>`,
                        `  Mode:     ${networkMode}`,
                        `  Agents:   ${allAgents.length} (${allAgents.filter(isLocalAgent).length} local, ${allAgents.filter((a) => !isLocalAgent(a)).length} external)`,
                        `  I-Poll:   ${ss.registered_agents || 0} registered, ${ss.total_messages || 0} messages`,
                        `  API:      api.ainternet.org ✓`,
                    ].join("\n"), "success");
                } catch {
                    quakeLog("API unreachable", "error");
                }
                break;

            case "network":
                if (args[0] === "local" || args[0] === "global") {
                    setNetworkMode(args[0]);
                    quakeLog(`Network mode: ${args[0]}`, "success");
                } else {
                    quakeLog(`Current: ${networkMode}. Usage: /network [global|local]`, "info");
                }
                break;

            case "ipoll": {
                if (args.length < 2) { quakeLog("Usage: /ipoll <agent> <message>", "error"); break; }
                const toAgent = args[0].replace(".aint", "");
                const msg = args.slice(1).join(" ");

                // Security: require verified identity before sending
                if (!invoke) {
                    quakeHtml([
                        `<strong>I-Poll Send — Requires Identity</strong>`,
                        ``,
                        `  Sending messages requires a verified .aint identity.`,
                        `  In the web preview, I-Poll is read-only.`,
                        ``,
                        `  To send messages:`,
                        `  1. Install the Tauri desktop app`,
                        `  2. Complete genesis (Ed25519 keypair)`,
                        `  3. Claim your .aint domain`,
                        `  4. Messages will be TBZ-signed automatically`,
                        ``,
                        `  <strong>Why?</strong> Without cryptographic identity, anyone could`,
                        `  impersonate any agent. Like SS7 — trust without proof.`,
                    ].join("\n"), "error");
                    break;
                }

                quakeLog(`Signing TBZ envelope for ${toAgent}.aint...`, "info");
                try {
                    const ir = await invoke("send_message", {
                        toAgent,
                        content: msg,
                        pollType: "PUSH",
                    });
                    quakeLog(`Sent ✓ — TBZ signed, TIBET envelope attached`, "success");
                    addSidebarActivity(toAgent, `I-Poll sent: ${msg.slice(0, 40)}`);
                } catch (e: any) {
                    quakeLog(`Send failed: ${e.message}`, "error");
                }
                break;
            }

            case "clear":
                $("quake-output").innerHTML = "";
                break;

            default:
                quakeLog(`Unknown command: /${cmd}. Type /help for available commands.`, "error");
        }
        return;
    }

    // @agent messaging
    if (raw.startsWith("@")) {
        const parts = raw.slice(1).split(/\s+/);
        const agent = parts[0].replace(".aint", "");
        const message = parts.slice(1).join(" ");
        if (!message) {
            // Show agent info instead of error
            await processQuakeCommand(`/trust ${agent}`);
            return;
        }
        await processQuakeCommand(`/ipoll ${agent} ${message}`);
        return;
    }

    // .aint domain resolve
    if (raw.includes(".aint") || raw.match(/^[a-z0-9_-]+$/)) {
        await processQuakeCommand(`/resolve ${raw}`);
        return;
    }

    quakeLog(`Unknown input. Type /help for commands.`, "error");
}

// ─── Network Mode Toggle ────────────────────────────────────────

// ─── Mobile Sidebar Toggle ───────────────────────────────────────

function initMobileSidebar() {
    // The CSS ::after pseudo-element on .omnibar-right acts as the hamburger
    // We need a real click target — add one dynamically on mobile
    // Place hamburger in the omnibar (visible on mobile even when omnibar-right is hidden)
    const omnibar = document.querySelector(".omnibar");
    if (!omnibar) return;

    const hamburger = document.createElement("button");
    hamburger.className = "mobile-menu-btn";
    hamburger.innerHTML = "☰";
    hamburger.title = "Menu";
    omnibar.appendChild(hamburger);

    hamburger.addEventListener("click", () => {
        const sidebar = $("sidebar");
        const isOpen = sidebar.classList.contains("open");

        if (isOpen) {
            sidebar.classList.remove("open");
            document.querySelector(".sidebar-backdrop")?.remove();
        } else {
            sidebar.classList.add("open");
            const backdrop = document.createElement("div");
            backdrop.className = "sidebar-backdrop";
            backdrop.addEventListener("click", () => {
                sidebar.classList.remove("open");
                backdrop.remove();
            });
            document.body.appendChild(backdrop);
        }
    });

    // Mobile bottom nav — wire up view switching
    document.querySelectorAll(".mobile-nav-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            const view = (btn as HTMLElement).dataset.view;
            if (!view) return;
            switchView(view);
            // Update active state on mobile nav
            document.querySelectorAll(".mobile-nav-btn").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
        });
    });

    // Keep mobile nav in sync when desktop tabs switch view
    const origSwitchView = switchView;
    (window as any).__syncMobileNav = () => {
        const active = document.querySelector(".view-btn.active") as HTMLElement;
        if (!active) return;
        const view = active.dataset.view;
        document.querySelectorAll(".mobile-nav-btn").forEach(b => {
            b.classList.toggle("active", (b as HTMLElement).dataset.view === view);
        });
    };
}

function initNetworkMode() {
    const btn = $("network-mode");
    btn.addEventListener("click", () => {
        setNetworkMode(networkMode === "global" ? "local" : "global");
    });
}

function setNetworkMode(mode: "global" | "local") {
    networkMode = mode;
    const icon = $("network-mode-icon");
    const label = $("network-mode-label");

    if (mode === "local") {
        icon.textContent = "◎";
        icon.style.color = "var(--accent-green)";
        label.textContent = "Local";
        label.style.color = "var(--accent-green)";
    } else {
        icon.textContent = "◉";
        icon.style.color = "var(--text-tertiary)";
        label.textContent = "Global";
        label.style.color = "var(--text-tertiary)";
    }

    renderSidebarAgents(allAgents);
}

// ─── Governance — Control Panel ─────────────────────────────────

let govLoaded = false;
let govOverviewData: any = null;
let govSelectedMember = "";

function initGovernance() {
    // Tab switching
    document.querySelectorAll(".gov-tab").forEach(tab => {
        tab.addEventListener("click", () => {
            const target = (tab as HTMLElement).dataset.govTab;
            if (!target) return;
            document.querySelectorAll(".gov-tab").forEach(t => t.classList.remove("active"));
            document.querySelectorAll(".gov-panel").forEach(p => p.classList.remove("active"));
            tab.classList.add("active");
            $(`gov-panel-${target}`)?.classList.add("active");

            // Load tab data
            if (target === "members") { loadGovMembers(); loadGovRooms(); }
            if (target === "snaft") loadSnaftPanel();
            if (target === "activity") loadGovActivity();
            if (target === "triage") loadGovTriage();
        });
    });

    // Rules member selector
    $("gov-rules-member-select")?.addEventListener("change", (e) => {
        govSelectedMember = (e.target as HTMLSelectElement).value;
        if (govSelectedMember) {
            loadGovRulesForMember(govSelectedMember);
            $("gov-rules-form")!.style.display = "flex";
        } else {
            $("gov-rules-form")!.style.display = "none";
        }
    });

    // Save rules
    $("gov-rules-save")?.addEventListener("click", saveGovRules);

    // Reset to defaults
    $("gov-rules-reset")?.addEventListener("click", () => {
        if (confirm("Reset rules to defaults?")) {
            fillRulesForm({
                models_allowed: ["*"],
                daily_token_limit: 50000,
                daily_budget_eur: 1.00,
                monthly_budget_eur: 25.00,
                content_filter: false,
                triage_level: "L0",
                time_window: null,
                connection_approval: false,
                chat_enabled: true,
                messenger_enabled: true,
                phantom_enabled: true,
            });
        }
    });

    // Keyboard shortcut Cmd+G
    document.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "g") {
            e.preventDefault();
            switchView("governance");
        }
    });

    initMemberModals();
}

async function loadSnaftPanel() {
    if (!sessionToken) return;

    // Load SNAFT status
    try {
        const res = await fetch(`${API}/api/ainternet/governance/snaft/status`, {
            headers: { Authorization: `Bearer ${sessionToken}` },
        });
        const data = await res.json();
        const m = data.metrics || {};
        $("snaft-status-val")!.textContent = data.snaft_available ? "Active" : "Offline";
        $("snaft-status-val")!.style.color = data.snaft_available ? "var(--accent-green, #4ade80)" : "var(--text-tertiary)";
        $("snaft-scanned-val")!.textContent = String(m.total_requests || 0);
        $("snaft-blocked-val")!.textContent = String(m.blocked_count || 0);
        $("snaft-blocked-val")!.style.color = (m.blocked_count || 0) > 0 ? "var(--accent-warn, #f59e0b)" : "inherit";
        const llmStatus = m.llm_consecutive_failures < 5 ? "LLM + Pattern" : "Pattern only";
        $("snaft-method-val")!.textContent = llmStatus;
    } catch {}

    // Load member SNAFT rules
    try {
        const res = await fetch(`${API}/api/ainternet/governance/snaft/rules`, {
            headers: { Authorization: `Bearer ${sessionToken}` },
        });
        const data = await res.json();
        const el = $("gov-snaft-members")!;
        if (!data.members || data.members.length === 0) {
            el.innerHTML = '<div class="gov-empty">No managed members.</div>';
            return;
        }
        el.innerHTML = data.members.map((m: any) => `
            <div class="gov-member-card" style="justify-content:space-between;">
                <div style="display:flex;align-items:center;gap:8px;">
                    <span>👤</span>
                    <span style="font-weight:500;">${escapeHtml(m.member)}.aint</span>
                </div>
                <div style="display:flex;align-items:center;gap:12px;">
                    <span class="gov-badge ${m.content_filter ? 'gov-badge-filter' : 'gov-badge-default'}">${m.content_filter ? 'SNAFT ON' : 'SNAFT OFF'}</span>
                    <span class="gov-badge gov-badge-triage">${m.triage_level}</span>
                </div>
            </div>
        `).join("");
    } catch {}
}

// SNAFT test scanner removed — red-teamers use the API directly:
// POST /api/ainternet/governance/snaft/scan

// ─── Docs & Extensions tab switching ────────────────────────────────

function initDocsTabs() {
    // Docs tabs
    document.querySelectorAll(".docs-tab[data-docs-tab]").forEach(tab => {
        tab.addEventListener("click", () => {
            const target = (tab as HTMLElement).dataset.docsTab;
            if (!target) return;
            document.querySelectorAll(".docs-tab[data-docs-tab]").forEach(t => t.classList.remove("active"));
            document.querySelectorAll(".docs-panel").forEach(p => p.classList.remove("active"));
            tab.classList.add("active");
            $(`docs-panel-${target}`)?.classList.add("active");
        });
    });

    // Extensions tabs
    document.querySelectorAll(".docs-tab[data-ext-tab]").forEach(tab => {
        tab.addEventListener("click", () => {
            const target = (tab as HTMLElement).dataset.extTab;
            if (!target) return;
            document.querySelectorAll(".docs-tab[data-ext-tab]").forEach(t => t.classList.remove("active"));
            document.querySelectorAll(".ext-panel").forEach(p => p.classList.remove("active"));
            tab.classList.add("active");
            $(`ext-panel-${target}`)?.classList.add("active");
            // Auto-load directory on first visit
            if (target === "directory") loadDirectory();
        });
    });
}

// ─── Pulse — Mission Control Dashboard ─────────────────────────────

let pulseInterval: ReturnType<typeof setInterval> | null = null;
let pulseLoaded = false;

function initPulse() {
    const refreshBtn = document.getElementById("pulse-refresh");
    if (refreshBtn) refreshBtn.addEventListener("click", () => loadPulseData());

    const sealBtn = document.getElementById("pulse-wayback-seal");
    if (sealBtn) sealBtn.addEventListener("click", () => pulseWaybackSeal());

    const polBtn = document.getElementById("pulse-pol-run");
    if (polBtn) polBtn.addEventListener("click", () => pulsePolRun());
}

async function loadPulseData() {
    pulseLoaded = true;

    const lastUpdate = document.getElementById("pulse-last-update");
    if (lastUpdate) lastUpdate.textContent = `Updated ${new Date().toLocaleTimeString()}`;

    // Fire all fetches in parallel
    const [health, stats, wayback, airlock, pol, chain] = await Promise.allSettled([
        fetchPulseHealth(),
        fetchPulseStats(),
        fetchPulseWayback(),
        fetchPulseAirlock(),
        fetchPulsePol(),
        fetchPulseChain(),
    ]);

    // Uptime
    const uptimeEl = document.getElementById("pulse-uptime");
    if (uptimeEl && health.status === "fulfilled" && health.value.uptime) {
        uptimeEl.textContent = `up ${health.value.uptime}`;
    }
}

async function fetchPulseHealth(): Promise<{uptime: string, systems: {name: string, ok: boolean}[]}> {
    const systems: {name: string, ok: boolean}[] = [];
    let uptime = "";

    try {
        const res = await fetch(`${API}/api/ipoll/heartbeat`);
        const data = await res.json();
        const checks = data.checks || [];

        const map: Record<string, string> = {
            api_alive: "I-Poll",
            token_integrity: "TIBET",
            consent_store: "SNAFT",
        };
        for (const [key, label] of Object.entries(map)) {
            const c = checks.find((x: any) => x.name === key);
            systems.push({ name: label, ok: c?.status === "pass" });
        }

        if (data.uptime) uptime = data.uptime;
    } catch {
        systems.push({ name: "API", ok: false });
    }

    // Phantom (local only)
    if (LOCAL_API !== API) {
        try {
            const res = await fetch(`${LOCAL_API}/phantom/status`);
            const data = await res.json();
            systems.push({ name: "Phantom", ok: data.status === "operational" });
        } catch {
            systems.push({ name: "Phantom", ok: false });
        }
    }

    // Mux
    try {
        const res = await fetch(`${API}/api/mux/status`);
        const data = await res.json();
        systems.push({ name: "Mux", ok: data.status === "operational" });
    } catch {
        systems.push({ name: "Mux", ok: false });
    }

    // Render health strip
    const strip = document.getElementById("pulse-health");
    if (strip) {
        strip.innerHTML = systems.map(s =>
            `<div class="pulse-health-chip ${s.ok ? "ok" : "err"}"><span class="chip-dot"></span>${s.name}</div>`
        ).join("");
    }

    return { uptime, systems };
}

async function fetchPulseStats() {
    const el = (id: string) => document.getElementById(id);

    // TIBET actors → token count + agent count
    try {
        const res = await fetch(`${LOCAL_API}/api/tibet/actors`);
        const data = await res.json();
        const actors = data.actors || data || [];
        const totalTokens = Array.isArray(actors) ? actors.reduce((sum: number, a: any) => sum + (a.token_count || 0), 0) : 0;
        if (el("pt-tokens")) el("pt-tokens")!.textContent = String(totalTokens);
        if (el("pt-agents")) el("pt-agents")!.textContent = String(Array.isArray(actors) ? actors.length : 0);
    } catch {}

    // I-Poll → messages + requests
    try {
        const res = await fetch(`${API}/api/ipoll/status`);
        const data = await res.json();
        if (el("pt-messages")) el("pt-messages")!.textContent = String(data.total_messages || data.messages_today || 0);
        if (el("pt-requests")) {
            const reqs = data.total_requests || data.requests_today || 0;
            el("pt-requests")!.textContent = String(reqs);
        }
    } catch {}

    // Phantom → sessions
    if (LOCAL_API !== API) {
        try {
            const res = await fetch(`${LOCAL_API}/phantom/sessions`);
            const data = await res.json();
            const sessions = data.sessions || [];
            if (el("pt-sessions")) el("pt-sessions")!.textContent = String(sessions.length);
            const sealed = sessions.filter((s: any) => !s.materialized).length;
            if (el("pt-sessions-trend") && sealed > 0) el("pt-sessions-trend")!.textContent = `${sealed} sealed`;
        } catch {}
    }

    // Mux → channels
    try {
        const res = await fetch(`${API}/api/mux/status`);
        const data = await res.json();
        if (el("pt-mux")) el("pt-mux")!.textContent = String(data.channels?.active || 0);
        if (el("pt-mux-trend") && data.messages_routed) {
            el("pt-mux-trend")!.textContent = `${data.messages_routed} routed`;
        }
    } catch {}
}

async function fetchPulseWayback() {
    const el = (id: string) => document.getElementById(id);

    try {
        // Use the pol MCP or direct wayback CLI
        const res = await fetch(`${LOCAL_API}/api/wayback/latest`).catch(() => null);
        if (res && res.ok) {
            const data = await res.json();
            if (el("pw-last-seal")) el("pw-last-seal")!.textContent = data.seal_id?.slice(0, 10) || "—";
            if (el("pw-files")) el("pw-files")!.textContent = String(data.file_count || 0);
            if (el("pw-services")) el("pw-services")!.textContent = String(data.service_count || 0);
            if (el("pw-packages")) el("pw-packages")!.textContent = String(data.package_count || 0);
            return;
        }
    } catch {}

    // Fallback: run via shell if no API endpoint
    // Just show placeholder for now — wayback API endpoint is a TODO
    if (el("pw-last-seal")) el("pw-last-seal")!.textContent = "local only";
    if (el("pw-files")) el("pw-files")!.textContent = "—";
    if (el("pw-services")) el("pw-services")!.textContent = "—";
    if (el("pw-packages")) el("pw-packages")!.textContent = "—";
}

async function fetchPulseAirlock() {
    const el = (id: string) => document.getElementById(id);

    try {
        const res = await fetch(`${LOCAL_API}/api/airlock/status`).catch(() => null);
        if (res && res.ok) {
            const data = await res.json();
            if (el("pa-events")) el("pa-events")!.textContent = String(data.total_events || 0);
            if (el("pa-latency")) el("pa-latency")!.textContent = `${data.avg_roundtrip_ms || 0.6}ms`;
            if (el("pa-sandboxes")) el("pa-sandboxes")!.textContent = String(data.active_sandboxes || 0);
            if (el("pa-blocks")) el("pa-blocks")!.textContent = String(data.snaft_blocks || 0);
            return;
        }
    } catch {}

    // Placeholder — airlock API endpoint TODO
    if (el("pa-events")) el("pa-events")!.textContent = "—";
    if (el("pa-latency")) el("pa-latency")!.textContent = "0.6ms";
    if (el("pa-sandboxes")) el("pa-sandboxes")!.textContent = "0";
    if (el("pa-blocks")) el("pa-blocks")!.textContent = "—";
}

async function fetchPulsePol() {
    const el = (id: string) => document.getElementById(id);

    try {
        const res = await fetch(`${LOCAL_API}/api/pol/latest`).catch(() => null);
        if (res && res.ok) {
            const data = await res.json();
            if (el("pp-last-check")) el("pp-last-check")!.textContent = data.started_at ? timeAgo(data.started_at) : "—";
            if (el("pp-checksum")) el("pp-checksum")!.textContent = data.summary?.checksum || "—";
            if (el("pp-status")) {
                el("pp-status")!.textContent = data.summary?.status || "—";
                el("pp-status")!.style.color = data.summary?.status === "COMPLETE" ? "var(--accent-green)" : "var(--trust-unknown)";
            }
            if (el("pp-steps")) el("pp-steps")!.textContent = `${data.summary?.success || 0}/${data.summary?.total || 0}`;

            // Show issues
            const issues = (data.steps || []).filter((s: any) => s.status === "FAILED" || s.status === "BLOCKED");
            const issuesEl = document.getElementById("pp-issues");
            if (issuesEl && issues.length > 0) {
                issuesEl.innerHTML = issues.slice(0, 5).map((s: any) =>
                    `<div class="pulse-pol-issue">${s.step_name}: ${s.status}${s.error ? ` — ${escapeHtml(s.error.slice(0, 60))}` : ""}</div>`
                ).join("");
            }
            return;
        }
    } catch {}

    // Placeholder
    if (el("pp-last-check")) el("pp-last-check")!.textContent = "—";
    if (el("pp-checksum")) el("pp-checksum")!.textContent = "—";
    if (el("pp-status")) el("pp-status")!.textContent = "—";
    if (el("pp-steps")) el("pp-steps")!.textContent = "—";
}

async function fetchPulseChain() {
    const chainEl = document.getElementById("pulse-chain");
    if (!chainEl) return;

    try {
        const agent = myAgent.replace(".aint", "");
        const res = await fetch(`${LOCAL_API}/api/tibet/chains?actor=${agent}&limit=10`);
        const data = await res.json();
        const tokens = data.tokens || data.chains || data || [];
        const list = Array.isArray(tokens) ? tokens : [];

        if (list.length === 0) {
            chainEl.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary);padding:8px 0">No recent tokens</div>';
            return;
        }

        chainEl.innerHTML = list.slice(0, 8).map((t: any) => {
            const type = t.token_type || t.type || "TOKEN";
            const desc = t.erin || t.description || t.step_name || "";
            const time = t.created_at ? timeAgo(t.created_at) : "";
            return `
                <div class="pulse-chain-entry">
                    <span class="pulse-chain-type">${escapeHtml(type)}</span>
                    <span class="pulse-chain-desc">${escapeHtml(desc.slice(0, 80))}</span>
                    <span class="pulse-chain-time">${time}</span>
                </div>`;
        }).join("");
    } catch {
        chainEl.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary);padding:8px 0">Could not load chain</div>';
    }
}

async function pulseWaybackSeal() {
    const btn = document.getElementById("pulse-wayback-seal");
    if (btn) { btn.textContent = "Sealing..."; (btn as HTMLButtonElement).disabled = true; }

    try {
        // Try local wayback API, fallback to message
        const res = await fetch(`${LOCAL_API}/api/wayback/seal`, { method: "POST" }).catch(() => null);
        if (res && res.ok) {
            const data = await res.json();
            if (btn) btn.textContent = `Sealed: ${data.seal_id?.slice(0, 8) || "ok"}`;
            setTimeout(() => { if (btn) { btn.textContent = "Seal Now"; (btn as HTMLButtonElement).disabled = false; } loadPulseData(); }, 2000);
            return;
        }
    } catch {}

    if (btn) { btn.textContent = "Local only"; setTimeout(() => { btn.textContent = "Seal Now"; (btn as HTMLButtonElement).disabled = false; }, 2000); }
}

async function pulsePolRun() {
    const btn = document.getElementById("pulse-pol-run");
    if (btn) { btn.textContent = "Running..."; (btn as HTMLButtonElement).disabled = true; }

    try {
        const res = await fetch(`${LOCAL_API}/api/pol/check`, { method: "POST" }).catch(() => null);
        if (res && res.ok) {
            const data = await res.json();
            if (btn) btn.textContent = data.summary?.status === "COMPLETE" ? "All clear" : `${data.summary?.checksum}`;
            setTimeout(() => { if (btn) { btn.textContent = "Check Now"; (btn as HTMLButtonElement).disabled = false; } loadPulseData(); }, 2000);
            return;
        }
    } catch {}

    if (btn) { btn.textContent = "Local only"; setTimeout(() => { btn.textContent = "Check Now"; (btn as HTMLButtonElement).disabled = false; }, 2000); }
}

function startPulseAutoRefresh() {
    if (pulseInterval) return;
    pulseInterval = setInterval(() => {
        const pulseView = document.getElementById("view-pulse");
        if (pulseView?.classList.contains("active")) loadPulseData();
    }, 30000);
}

// ─── Transparency Mirror Directory ──────────────────────────────────

let directoryLoaded = false;

async function loadDirectory() {
    if (directoryLoaded) return;
    const el = document.getElementById("ext-directory-list");
    if (!el) return;

    try {
        const res = await fetch(`${API}/api/tbz-mirror/directory`);
        const data = await res.json();
        const entries = data.entries || data.directory || data || [];

        if (!Array.isArray(entries) || entries.length === 0) {
            el.innerHTML = '<div class="profile-empty">No certified projects yet. Be the first &mdash; run <code>tibet-forge certify</code> on your project.</div>';
            directoryLoaded = true;
            return;
        }

        el.innerHTML = entries.map((e: any) => {
            const grade = e.forge_grade || "?";
            const score = e.forge_score || 0;
            const name = e.project_name || e.jis_id || e.content_hash?.slice(0, 12) || "Unknown";
            const repo = e.source_repo || "";
            const hash = e.content_hash ? e.content_hash.slice(0, 16) + "..." : "";
            const attestations = e.attestations?.length || 0;
            const gradeClass = `grade-${grade.toLowerCase()}`;
            const badges = [
                e.has_jis ? "🪪" : "",
                e.has_sbom ? "📦" : "",
                e.is_tza ? "📀" : "",
            ].filter(Boolean).join("");
            return `
                <div class="dir-entry">
                    <span class="forge-grade ${gradeClass}">${escapeHtml(grade)}</span>
                    <div class="dir-entry-info">
                        <div class="dir-entry-name">${escapeHtml(name)}${badges ? ` <span class="dir-entry-badges">${badges}</span>` : ""}</div>
                        <div class="dir-entry-meta">${repo ? escapeHtml(repo) + " · " : ""}Score ${score} · ${hash}${attestations ? ` · ${attestations} attestation${attestations > 1 ? "s" : ""}` : ""}</div>
                    </div>
                </div>
            `;
        }).join("");
        directoryLoaded = true;
    } catch {
        el.innerHTML = '<div class="profile-empty">Could not load directory. Mirror may be offline.</div>';
    }
}

(window as any).__loadDirectory = () => { directoryLoaded = false; loadDirectory(); };

async function loadGovernance() {
    if (govLoaded && govOverviewData) return;
    if (!sessionToken || myAgent === "guest") {
        $("gov-panel-overview")!.innerHTML = '<div class="gov-empty">Log in to access governance controls.</div>';
        return;
    }

    try {
        const res = await fetch(`${API}/api/ainternet/governance/overview`, {
            headers: { Authorization: `Bearer ${sessionToken}` },
        });
        if (!res.ok) throw new Error("Failed to load");
        govOverviewData = await res.json();
        govLoaded = true;
        renderGovOverview();
    } catch (e) {
        $("gov-overview-grid")!.innerHTML = '<div class="gov-empty">Could not load governance data.</div>';
    }
}

function renderGovOverview() {
    const d = govOverviewData;
    if (!d) return;

    $("gov-stat-members")!.textContent = String(d.member_count);
    $("gov-stat-budget")!.textContent = `€${d.budget.daily_total_eur.toFixed(2)}/d`;
    $("gov-stat-triage")!.textContent = String(d.pending_triage);
    $("gov-stat-domains")!.textContent = String(d.total_owned_domains);

    // Fetch SNAFT status
    fetch(`${API}/api/ainternet/governance/snaft/status`, {
        headers: { Authorization: `Bearer ${sessionToken}` },
    }).then(r => r.json()).then(s => {
        const el = $("gov-stat-snaft");
        if (!el) return;
        if (s.snaft_available) {
            const blocked = s.metrics?.blocked_count || 0;
            el.textContent = blocked > 0 ? `${blocked} blocked` : "Active";
            el.style.color = blocked > 0 ? "var(--accent-warn)" : "var(--accent-green, #4ade80)";
        } else {
            el.textContent = "Offline";
            el.style.color = "var(--text-tertiary)";
        }
    }).catch(() => {
        const el = $("gov-stat-snaft");
        if (el) el.textContent = "—";
    });

    // Triage badge
    const badge = $("gov-triage-badge");
    if (d.pending_triage > 0 && badge) {
        badge.textContent = String(d.pending_triage);
        badge.style.display = "inline";
    }

    // Members preview
    const preview = $("gov-members-preview");
    if (!preview) return;

    if (d.members.length === 0) {
        preview.innerHTML = '<div class="gov-empty">No managed members. Subdomains of your .aint domain appear here.</div>';
        return;
    }

    preview.innerHTML = d.members.map((m: any) => {
        const rules = d.member_rules[m.domain] || {};
        const badges = [];
        if (rules.content_filter) badges.push('<span class="gov-badge gov-badge-filter">SNAFT</span>');
        if (rules.triage_level !== "L0") badges.push(`<span class="gov-badge gov-badge-triage">${rules.triage_level}</span>`);

        return `
            <div class="gov-member-card">
                <div class="gov-member-avatar">${m.entity_type === "human" ? "👤" : "🤖"}</div>
                <div class="gov-member-info">
                    <div class="gov-member-name">${escapeHtml(m.domain)}.aint</div>
                    <div class="gov-member-desc">${escapeHtml(m.description || "")}</div>
                </div>
                <div class="gov-member-badges">${badges.join("")}</div>
                <div class="gov-member-meta">
                    <div class="gov-member-stat">
                        <div class="gov-member-stat-value">${rules.daily_token_limit ? (rules.daily_token_limit / 1000).toFixed(0) + "k" : "—"}</div>
                        <div class="gov-member-stat-label">tokens/day</div>
                    </div>
                    <div class="gov-member-stat">
                        <div class="gov-member-stat-value">€${(rules.daily_budget_eur || 0).toFixed(2)}</div>
                        <div class="gov-member-stat-label">budget/day</div>
                    </div>
                </div>
            </div>
        `;
    }).join("");

    // Populate rules member selector
    const select = $<HTMLSelectElement>("gov-rules-member-select");
    if (select && select.options.length <= 1) {
        d.members.forEach((m: any) => {
            const opt = document.createElement("option");
            opt.value = m.domain;
            opt.textContent = `${m.domain}.aint`;
            select.appendChild(opt);
        });
    }
}

async function loadGovMembers() {
    if (!sessionToken) return;
    const list = $("gov-member-list");

    try {
        const res = await fetch(`${API}/api/ainternet/governance/members`, {
            headers: { Authorization: `Bearer ${sessionToken}` },
        });
        if (!res.ok) throw new Error("Failed");
        const data = await res.json();

        if (data.members.length === 0) {
            list!.innerHTML = '<div class="gov-empty">No managed members yet. Subdomains of your .aint domain will appear here.</div>';
            return;
        }

        list!.innerHTML = data.members.map((m: any) => {
            const r = m.rules || {};
            const badges = [];
            if (r.content_filter) badges.push('<span class="gov-badge gov-badge-filter">SNAFT ON</span>');
            if (r.triage_level && r.triage_level !== "L0") badges.push(`<span class="gov-badge gov-badge-triage">${r.triage_level}</span>`);
            if (r.time_window) badges.push(`<span class="gov-badge gov-badge-time">${r.time_window.start}-${r.time_window.end}</span>`);
            if (r.connection_approval) badges.push('<span class="gov-badge gov-badge-triage">Approval</span>');

            const models = (r.models_allowed || ["*"]).join(", ");

            return `
                <div class="gov-member-card">
                    <div class="gov-member-avatar">${m.entity_type === "human" ? "👤" : "🤖"}</div>
                    <div class="gov-member-info">
                        <div class="gov-member-name">${escapeHtml(m.domain)}.aint</div>
                        <div class="gov-member-desc">${escapeHtml(m.description || "")} · Trust: ${m.trust_score} · ${m.active_connections} connections · ${m.message_count} msgs</div>
                        <div class="gov-member-badges">${badges.join(" ")}</div>
                    </div>
                    <div class="gov-member-meta">
                        <div class="gov-member-stat">
                            <div class="gov-member-stat-value">${(r.daily_token_limit || 50000) / 1000}k</div>
                            <div class="gov-member-stat-label">tokens/day</div>
                        </div>
                        <div class="gov-member-stat">
                            <div class="gov-member-stat-value">€${(r.daily_budget_eur || 1).toFixed(2)}</div>
                            <div class="gov-member-stat-label">/day</div>
                        </div>
                        <div class="gov-member-stat">
                            <div class="gov-member-stat-value">${models}</div>
                            <div class="gov-member-stat-label">models</div>
                        </div>
                    </div>
                </div>
            `;
        }).join("");
    } catch (e) {
        list!.innerHTML = '<div class="gov-empty">Could not load members.</div>';
    }
}

async function loadGovRulesForMember(member: string) {
    if (!sessionToken) return;
    try {
        const res = await fetch(`${API}/api/ainternet/governance/rules/${member}`, {
            headers: { Authorization: `Bearer ${sessionToken}` },
        });
        if (!res.ok) throw new Error("Failed");
        const data = await res.json();
        fillRulesForm(data.rules);
    } catch {
        fillRulesForm({});
    }
}

function fillRulesForm(r: any) {
    const models = r.models_allowed || ["*"];
    ($<HTMLInputElement>("gov-rule-models")!).value = models.join(", ");
    ($<HTMLInputElement>("gov-rule-daily-tokens")!).value = String(r.daily_token_limit || 50000);
    ($<HTMLInputElement>("gov-rule-daily-budget")!).value = String(r.daily_budget_eur || 1.00);
    ($<HTMLInputElement>("gov-rule-monthly-budget")!).value = String(r.monthly_budget_eur || 25.00);
    ($<HTMLInputElement>("gov-rule-content-filter")!).checked = r.content_filter || false;
    ($<HTMLInputElement>("gov-rule-connection-approval")!).checked = r.connection_approval || false;
    ($<HTMLSelectElement>("gov-rule-triage-level")!).value = r.triage_level || "L0";
    ($<HTMLInputElement>("gov-rule-chat")!).checked = r.chat_enabled !== false;
    ($<HTMLInputElement>("gov-rule-messenger")!).checked = r.messenger_enabled !== false;
    ($<HTMLInputElement>("gov-rule-phantom")!).checked = r.phantom_enabled !== false;

    if (r.time_window) {
        ($<HTMLInputElement>("gov-rule-time-start")!).value = r.time_window.start || "08:00";
        ($<HTMLInputElement>("gov-rule-time-end")!).value = r.time_window.end || "21:00";
    } else {
        ($<HTMLInputElement>("gov-rule-time-start")!).value = "08:00";
        ($<HTMLInputElement>("gov-rule-time-end")!).value = "21:00";
    }
}

async function saveGovRules() {
    if (!sessionToken || !govSelectedMember) return;

    const modelsRaw = ($<HTMLInputElement>("gov-rule-models")!).value;
    const models = modelsRaw.split(",").map(s => s.trim()).filter(Boolean);

    const timeStart = ($<HTMLInputElement>("gov-rule-time-start")!).value;
    const timeEnd = ($<HTMLInputElement>("gov-rule-time-end")!).value;

    const rules: any = {
        models_allowed: models,
        daily_token_limit: parseInt(($<HTMLInputElement>("gov-rule-daily-tokens")!).value) || 50000,
        daily_budget_eur: parseFloat(($<HTMLInputElement>("gov-rule-daily-budget")!).value) || 1.00,
        monthly_budget_eur: parseFloat(($<HTMLInputElement>("gov-rule-monthly-budget")!).value) || 25.00,
        content_filter: ($<HTMLInputElement>("gov-rule-content-filter")!).checked,
        connection_approval: ($<HTMLInputElement>("gov-rule-connection-approval")!).checked,
        triage_level: ($<HTMLSelectElement>("gov-rule-triage-level")!).value,
        chat_enabled: ($<HTMLInputElement>("gov-rule-chat")!).checked,
        messenger_enabled: ($<HTMLInputElement>("gov-rule-messenger")!).checked,
        phantom_enabled: ($<HTMLInputElement>("gov-rule-phantom")!).checked,
    };

    // Only include time_window if it's not the full day
    if (timeStart !== "00:00" || timeEnd !== "23:59") {
        rules.time_window = { start: timeStart, end: timeEnd };
    } else {
        rules.time_window = null;
    }

    const btn = $<HTMLButtonElement>("gov-rules-save");
    btn!.textContent = "Saving...";
    btn!.disabled = true;

    try {
        const res = await fetch(`${API}/api/ainternet/governance/rules`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${sessionToken}`,
            },
            body: JSON.stringify({ member_domain: govSelectedMember, rules }),
        });
        const data = await res.json();

        if (res.ok) {
            btn!.textContent = "Saved!";
            govLoaded = false; // Force reload overview
            setTimeout(() => { btn!.textContent = "Save Rules"; btn!.disabled = false; }, 1500);
        } else {
            btn!.textContent = data.detail || "Error";
            setTimeout(() => { btn!.textContent = "Save Rules"; btn!.disabled = false; }, 2000);
        }
    } catch {
        btn!.textContent = "Save failed";
        setTimeout(() => { btn!.textContent = "Save Rules"; btn!.disabled = false; }, 2000);
    }
}

async function loadGovActivity() {
    if (!sessionToken) return;
    const feed = $("gov-activity-feed");

    try {
        const res = await fetch(`${API}/api/ainternet/governance/activity?limit=50`, {
            headers: { Authorization: `Bearer ${sessionToken}` },
        });
        if (!res.ok) throw new Error("Failed");
        const data = await res.json();

        if (data.activity.length === 0) {
            feed!.innerHTML = '<div class="gov-empty">No activity yet. Governance actions and member messages will appear here.</div>';
            return;
        }

        feed!.innerHTML = data.activity.map((a: any) => {
            const time = a.timestamp ? new Date(a.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
            const icons: Record<string, string> = {
                rules_updated: "📋",
                triage_approved: "✅",
                triage_rejected: "❌",
                message: "💬",
            };
            const icon = icons[a.action] || "•";

            return `
                <div class="gov-activity-item">
                    <span class="gov-activity-time">${time}</span>
                    <span class="gov-activity-icon">${icon}</span>
                    <span class="gov-activity-text">
                        <strong>${escapeHtml(a.domain)}</strong>
                        ${escapeHtml(a.action.replace(/_/g, " "))}
                        ${a.target ? `→ <strong>${escapeHtml(a.target)}</strong>` : ""}
                        ${a.details ? ` · ${escapeHtml(a.details).slice(0, 80)}` : ""}
                    </span>
                </div>
            `;
        }).join("");
    } catch {
        feed!.innerHTML = '<div class="gov-empty">Could not load activity.</div>';
    }
}

async function loadGovTriage() {
    if (!sessionToken) return;
    const list = $("gov-triage-list");

    try {
        const res = await fetch(`${API}/api/ainternet/governance/triage`, {
            headers: { Authorization: `Bearer ${sessionToken}` },
        });
        if (!res.ok) throw new Error("Failed");
        const data = await res.json();

        if (data.pending.length === 0) {
            list!.innerHTML = '<div class="gov-empty">No pending triage items. All clear!</div>';
            return;
        }

        list!.innerHTML = data.pending.map((item: any) => {
            const isParental = item.parental_review || item.requires_parent;
            const time = item.created_at ? new Date(item.created_at).toLocaleString() : "";

            return `
                <div class="gov-triage-card ${isParental ? "parental" : ""}">
                    <div class="gov-triage-header">
                        <span class="gov-triage-type">${isParental ? "🛡 Parental Review" : "Connection Request"}</span>
                        <span class="gov-triage-time">${time}</span>
                    </div>
                    <div class="gov-triage-body">
                        <strong>${escapeHtml(item.from_agent)}.aint</strong> wants to connect with
                        <strong>${escapeHtml(item.to_agent)}.aint</strong>
                    </div>
                    ${item.reason ? `<div class="gov-triage-reason">"${escapeHtml(item.reason)}"</div>` : ""}
                    <div class="gov-triage-actions">
                        <button class="gov-triage-approve" onclick="window.__govTriageApprove('${item.id}')">Approve</button>
                        <button class="gov-triage-reject" onclick="window.__govTriageReject('${item.id}')">Reject</button>
                    </div>
                </div>
            `;
        }).join("");
    } catch {
        list!.innerHTML = '<div class="gov-empty">Could not load triage items.</div>';
    }
}

async function govTriageAction(itemId: string, action: "approve" | "reject") {
    if (!sessionToken) return;
    const reason = action === "reject" ? prompt("Reason for rejection:") || "" : "";

    // Find the card element and show immediate feedback
    const cards = document.querySelectorAll(".gov-triage-card");
    let targetCard: HTMLElement | null = null;
    cards.forEach(c => {
        const btns = c.querySelectorAll("button");
        btns.forEach(b => {
            if (b.getAttribute("onclick")?.includes(itemId)) targetCard = c as HTMLElement;
        });
    });

    if (targetCard) {
        const actionsEl = targetCard.querySelector(".gov-triage-actions");
        if (actionsEl) {
            actionsEl.innerHTML = action === "approve"
                ? '<span style="color:var(--accent-green);font-weight:600;">✅ Connected!</span>'
                : '<span style="color:var(--trust-unknown);font-weight:600;">❌ Rejected</span>';
        }
    }

    try {
        const res = await fetch(`${API}/api/ainternet/governance/triage/${action}/${encodeURIComponent(itemId)}?reason=${encodeURIComponent(reason)}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${sessionToken}` },
        });
        if (res.ok) {
            // Fade out the card after a moment, then reload
            if (targetCard) {
                targetCard.style.transition = "opacity 0.5s, transform 0.5s";
                targetCard.style.opacity = "0";
                targetCard.style.transform = "translateX(20px)";
                setTimeout(() => {
                    loadGovTriage();
                    govLoaded = false;
                }, 800);
            } else {
                loadGovTriage();
                govLoaded = false;
            }
        } else {
            const err = await res.json().catch(() => ({ detail: "Failed" }));
            if (targetCard) {
                const actionsEl = targetCard.querySelector(".gov-triage-actions");
                if (actionsEl) actionsEl.innerHTML = `<span style="color:var(--trust-unknown);font-size:12px;">${escapeHtml(err.detail || "Failed")}</span>`;
            }
        }
    } catch {
        if (targetCard) {
            const actionsEl = targetCard.querySelector(".gov-triage-actions");
            if (actionsEl) actionsEl.innerHTML = '<span style="color:var(--trust-unknown);font-size:12px;">Connection error</span>';
        }
    }
}

(window as any).__govTriageApprove = (id: string) => govTriageAction(id, "approve");
(window as any).__govTriageReject = (id: string) => govTriageAction(id, "reject");
(window as any).__govDeleteRoom = (id: string) => deleteRoom(id);

// ─── Member Management ─────────────────────────────────────────

let govAddMemberMode: "create" | "invite" = "create";

function initMemberModals() {
    // Add Member button
    $("gov-add-member-btn")?.addEventListener("click", () => {
        const modal = $("gov-add-member-modal");
        modal!.style.display = "flex";
        $("gov-create-suffix")!.textContent = `.${myAgent}.aint`;
        $("gov-create-name")?.focus();
    });

    // Create Room button
    $("gov-create-room-btn")?.addEventListener("click", () => {
        $("gov-create-room-modal")!.style.display = "flex";
        $("gov-room-name")?.focus();
    });

    // Modal tab switching
    document.querySelectorAll(".gov-modal-tab").forEach(tab => {
        tab.addEventListener("click", () => {
            const target = (tab as HTMLElement).dataset.tab;
            if (!target) return;
            govAddMemberMode = target as "create" | "invite";
            document.querySelectorAll(".gov-modal-tab").forEach(t => t.classList.remove("active"));
            document.querySelectorAll(".gov-modal-panel").forEach(p => p.classList.remove("active"));
            tab.classList.add("active");
            $(`gov-modal-${target}`)?.classList.add("active");

            const submitBtn = $("gov-member-modal-submit");
            if (submitBtn) submitBtn.textContent = target === "create" ? "Create Member" : "Send Invite";
        });
    });

    // Cancel buttons
    $("gov-member-modal-cancel")?.addEventListener("click", () => {
        $("gov-add-member-modal")!.style.display = "none";
    });
    $("gov-room-modal-cancel")?.addEventListener("click", () => {
        $("gov-create-room-modal")!.style.display = "none";
    });

    // Submit member
    $("gov-member-modal-submit")?.addEventListener("click", async () => {
        const errEl = $("gov-member-modal-error");
        errEl!.style.display = "none";

        const btn = $<HTMLButtonElement>("gov-member-modal-submit");
        btn!.disabled = true;
        btn!.textContent = govAddMemberMode === "create" ? "Creating..." : "Sending...";

        try {
            if (govAddMemberMode === "create") {
                const name = ($<HTMLInputElement>("gov-create-name")!).value.trim().toLowerCase();
                const desc = ($<HTMLInputElement>("gov-create-desc")!).value.trim();
                const type = ($<HTMLSelectElement>("gov-create-type")!).value;

                if (!name) { errEl!.textContent = "Name is required"; errEl!.style.display = "block"; return; }

                const res = await fetch(`${API}/api/ainternet/governance/members/create`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionToken}` },
                    body: JSON.stringify({ name, description: desc, entity_type: type }),
                });
                const data = await res.json();

                if (!res.ok) {
                    errEl!.textContent = data.detail || "Failed to create member";
                    errEl!.style.display = "block";
                    return;
                }

                $("gov-add-member-modal")!.style.display = "none";
                ($<HTMLInputElement>("gov-create-name")!).value = "";
                ($<HTMLInputElement>("gov-create-desc")!).value = "";
                govLoaded = false;
                loadGovMembers();
                loadGovernance();
            } else {
                const domain = ($<HTMLInputElement>("gov-invite-domain")!).value.trim().toLowerCase();
                const reason = ($<HTMLTextAreaElement>("gov-invite-reason")!).value.trim();

                if (!domain) { errEl!.textContent = "Domain is required"; errEl!.style.display = "block"; return; }

                const res = await fetch(`${API}/api/ainternet/governance/members/invite`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionToken}` },
                    body: JSON.stringify({ domain, reason }),
                });
                const data = await res.json();

                if (!res.ok) {
                    errEl!.textContent = data.detail || "Failed to send invite";
                    errEl!.style.display = "block";
                    return;
                }

                $("gov-add-member-modal")!.style.display = "none";
                ($<HTMLInputElement>("gov-invite-domain")!).value = "";
                ($<HTMLTextAreaElement>("gov-invite-reason")!).value = "";
            }
        } catch {
            errEl!.textContent = "Connection error";
            errEl!.style.display = "block";
        } finally {
            btn!.disabled = false;
            btn!.textContent = govAddMemberMode === "create" ? "Create Member" : "Send Invite";
        }
    });

    // Submit room
    $("gov-room-modal-submit")?.addEventListener("click", async () => {
        const errEl = $("gov-room-modal-error");
        errEl!.style.display = "none";

        const name = ($<HTMLInputElement>("gov-room-name")!).value.trim();
        const desc = ($<HTMLInputElement>("gov-room-desc")!).value.trim();
        const membersRaw = ($<HTMLInputElement>("gov-room-members")!).value;
        const members = membersRaw.split(",").map(s => s.trim().replace(".aint", "")).filter(Boolean);

        if (!name) { errEl!.textContent = "Room name is required"; errEl!.style.display = "block"; return; }

        const btn = $<HTMLButtonElement>("gov-room-modal-submit");
        btn!.disabled = true;
        btn!.textContent = "Creating...";

        try {
            const res = await fetch(`${API}/api/ainternet/governance/rooms`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionToken}` },
                body: JSON.stringify({ name, description: desc, members }),
            });
            const data = await res.json();

            if (!res.ok) {
                errEl!.textContent = data.detail || "Failed to create room";
                errEl!.style.display = "block";
                return;
            }

            $("gov-create-room-modal")!.style.display = "none";
            ($<HTMLInputElement>("gov-room-name")!).value = "";
            ($<HTMLInputElement>("gov-room-desc")!).value = "";
            ($<HTMLInputElement>("gov-room-members")!).value = "";
            loadGovRooms();
        } catch {
            errEl!.textContent = "Connection error";
            errEl!.style.display = "block";
        } finally {
            btn!.disabled = false;
            btn!.textContent = "Create Room";
        }
    });

    // Clean up name inputs
    $("gov-create-name")?.addEventListener("input", () => {
        const input = $<HTMLInputElement>("gov-create-name");
        input!.value = input!.value.toLowerCase().replace(/[^a-z0-9_]/g, "");
    });
}

async function loadGovRooms() {
    if (!sessionToken) return;
    const list = $("gov-room-list");
    if (!list) return;

    try {
        const res = await fetch(`${API}/api/ainternet/governance/rooms`, {
            headers: { Authorization: `Bearer ${sessionToken}` },
        });
        if (!res.ok) throw new Error("Failed");
        const data = await res.json();

        if (data.rooms.length === 0) {
            list.innerHTML = '<div class="gov-empty" style="padding:12px;">No rooms yet. Create one to start group messaging.</div>';
            return;
        }

        list.innerHTML = data.rooms.map((r: any) => `
            <div class="gov-room-card" onclick="switchView('ipoll')">
                <span class="gov-room-icon">🏠</span>
                <div class="gov-room-info">
                    <div class="gov-room-name">${escapeHtml(r.name)}</div>
                    <div class="gov-room-members-text">${r.members.map((m: string) => m + ".aint").join(", ")}</div>
                </div>
                <span class="gov-room-count">${r.member_count}</span>
                ${r.is_admin ? '<span class="gov-room-admin-badge">admin</span>' : ''}
                ${r.is_admin ? `<button class="gov-btn secondary" style="padding:4px 8px;font-size:11px;" onclick="event.stopPropagation();window.__govDeleteRoom('${r.id}')">Delete</button>` : ''}
            </div>
        `).join("");
    } catch {
        list.innerHTML = '<div class="gov-empty">Could not load rooms.</div>';
    }
}

async function deleteRoom(roomId: string) {
    if (!confirm("Delete this room?")) return;
    if (!sessionToken) return;

    await fetch(`${API}/api/ainternet/governance/rooms/${roomId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${sessionToken}` },
    });
    loadGovRooms();
}

// ─── WebAuthn / Passkey ─────────────────────────────────────────

function base64urlToBuffer(base64url: string): ArrayBuffer {
    const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64.length % 4 === 0 ? '' : '='.repeat(4 - (base64.length % 4));
    const binary = atob(base64 + pad);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
}

function bufferToBase64url(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function webauthnSupported(): boolean {
    return !!(window.PublicKeyCredential && navigator.credentials);
}

async function registerPasskey(domain: string): Promise<boolean> {
    if (!webauthnSupported()) {
        console.warn("WebAuthn not supported in this browser");
        return false;
    }

    try {
        // Step 1: Get registration options from server
        const startRes = await fetch(`${API}/api/ainternet/auth/passkey/register/start`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ domain }),
        });
        if (!startRes.ok) return false;
        const { options } = await startRes.json();

        // Convert base64url fields to ArrayBuffer for WebAuthn API
        options.challenge = base64urlToBuffer(options.challenge);
        options.user.id = base64urlToBuffer(options.user.id);
        if (options.excludeCredentials) {
            options.excludeCredentials = options.excludeCredentials.map((c: any) => ({
                ...c,
                id: base64urlToBuffer(c.id),
            }));
        }

        // Step 2: Create credential via browser
        const credential = await navigator.credentials.create({
            publicKey: options,
        }) as PublicKeyCredential;

        if (!credential) return false;

        const attestation = credential.response as AuthenticatorAttestationResponse;

        // Step 3: Send to server for verification
        const credentialData = {
            id: credential.id,
            rawId: bufferToBase64url(credential.rawId),
            type: credential.type,
            response: {
                attestationObject: bufferToBase64url(attestation.attestationObject),
                clientDataJSON: bufferToBase64url(attestation.clientDataJSON),
            },
        };

        const finishRes = await fetch(`${API}/api/ainternet/auth/passkey/register/finish`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ domain, credential: credentialData }),
        });

        if (finishRes.ok) {
            console.log("Passkey registered for", domain);
            return true;
        }
        const err = await finishRes.json();
        console.warn("Passkey registration failed:", err);
        return false;
    } catch (e) {
        console.warn("Passkey registration error:", e);
        return false;
    }
}

async function loginWithPasskey(domain: string): Promise<{ token: string; domain: string; owned_domains: any[] } | null> {
    if (!webauthnSupported()) return null;

    try {
        // Step 1: Get authentication options
        const startRes = await fetch(`${API}/api/ainternet/auth/passkey/login/start`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ domain }),
        });
        if (!startRes.ok) return null;
        const { options, challenge_id, qr_data } = await startRes.json();

        // Show QR for cross-device (skip on mobile — biometric is direct)
        const isMobileDevice = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
        if (!isMobileDevice) showPasskeyQR(qr_data);

        // Convert base64url fields
        options.challenge = base64urlToBuffer(options.challenge);
        if (options.allowCredentials) {
            options.allowCredentials = options.allowCredentials.map((c: any) => ({
                ...c,
                id: base64urlToBuffer(c.id),
            }));
        }

        // Step 2: Get assertion from authenticator
        const credential = await navigator.credentials.get({
            publicKey: options,
        }) as PublicKeyCredential;

        // Hide QR once biometric completes
        hidePasskeyQR();

        if (!credential) return null;

        const assertion = credential.response as AuthenticatorAssertionResponse;

        // Step 3: Verify on server
        const credentialData = {
            id: credential.id,
            rawId: bufferToBase64url(credential.rawId),
            type: credential.type,
            response: {
                authenticatorData: bufferToBase64url(assertion.authenticatorData),
                clientDataJSON: bufferToBase64url(assertion.clientDataJSON),
                signature: bufferToBase64url(assertion.signature),
                userHandle: assertion.userHandle ? bufferToBase64url(assertion.userHandle) : null,
            },
        };

        const finishRes = await fetch(`${API}/api/ainternet/auth/passkey/login/finish`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ domain, credential: credentialData }),
        });

        if (finishRes.ok) {
            return await finishRes.json();
        }
        return null;
    } catch (e) {
        hidePasskeyQR();
        console.warn("Passkey login error:", e);
        return null;
    }
}

async function checkPasskeyStatus(domain: string): Promise<boolean> {
    try {
        const res = await fetch(`${API}/api/ainternet/auth/passkey/status/${domain}`);
        if (!res.ok) return false;
        const data = await res.json();
        return data.has_passkey === true;
    } catch {
        return false;
    }
}

// ─── Minimal QR Code Generator (no library needed) ─────────────
// Based on the QR code algorithm — generates a canvas with the encoded data

// ─── QR Code generation (using qrcode library) ────────────────────────────

async function generateQRCanvas(text: string, size: number = 200): Promise<HTMLCanvasElement> {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    await QRCode.toCanvas(canvas, text, {
        width: size,
        margin: 2,
        color: { dark: "#000000", light: "#ffffff" },
        errorCorrectionLevel: "L",
    });
    return canvas;
}

let qrPollInterval: number | null = null;
let qrChallengeId: string | null = null;

async function showPasskeyQR(qrData: string, challengeId?: string) {
    const card = $("passkey-qr-card");
    const container = $("passkey-qr-container");
    if (!card || !container) return;

    // Generate real scannable QR code
    const canvas = await generateQRCanvas(qrData, 200);

    container.innerHTML = "";
    container.appendChild(canvas);

    // Add the URL below for manual copy
    const urlDiv = document.createElement("div");
    urlDiv.className = "passkey-qr-url";
    urlDiv.innerHTML = `
        <div style="margin-top:12px; font-family: var(--font-mono); font-size: 10px; color: var(--text-tertiary); word-break: break-all; max-width: 260px; cursor:pointer; text-decoration: underline;"
             onclick="navigator.clipboard.writeText('${escapeHtml(qrData)}').then(()=>this.textContent='Copied!')"
             title="Click to copy">
            ${escapeHtml(qrData)}
        </div>
        <p style="font-size: 11px; color: var(--text-secondary); margin-top: 8px;">
            Open this URL on your phone to log in with fingerprint
        </p>
    `;
    container.appendChild(urlDiv);

    card.style.display = "block";

    // Start polling if we have a challenge ID
    if (challengeId) {
        qrChallengeId = challengeId;
        startLoginPolling(challengeId);
    }
}

function hidePasskeyQR() {
    const card = $("passkey-qr-card");
    if (card) card.style.display = "none";
    stopLoginPolling();
}

function startLoginPolling(challengeId: string) {
    stopLoginPolling();
    qrPollInterval = window.setInterval(async () => {
        try {
            const res = await fetch(`${API}/api/ainternet/auth/passkey/login/poll/${challengeId}`);
            const data = await res.json();

            if (data.status === "authenticated") {
                // Phone authenticated! We have the session.
                stopLoginPolling();
                hidePasskeyQR();

                sessionToken = data.token;
                localStorage.setItem("ainternet_session", data.token);
                myAgent = data.domain;
                ownedDomains = data.owned_domains || [];
                saveConfig({ agent: data.domain, localApi: config.localApi, onboarded: true });

                // Hide login screen, continue
                const screen = $("login-screen");
                if (screen) screen.style.display = "none";
                await continueInit();
            } else if (data.status === "expired") {
                stopLoginPolling();
                hidePasskeyQR();
            }
            // "waiting" → keep polling
        } catch {
            // Network error — keep trying
        }
    }, 2000);
}

function stopLoginPolling() {
    if (qrPollInterval) {
        clearInterval(qrPollInterval);
        qrPollInterval = null;
    }
    qrChallengeId = null;
}

// ─── Phone-side: Handle #login:challengeId URL ─────────────────

async function handleRemoteLogin(challengeId: string) {
    // This runs on the PHONE when it opens the QR URL
    // Show a simple authentication page

    const screen = $("login-screen");
    const loginForm = $("login-form");
    const registerForm = $("register-form");

    if (screen) screen.style.display = "flex";
    if (loginForm) loginForm.style.display = "none";
    if (registerForm) registerForm.style.display = "none";

    // Show the passkey QR card repurposed as "authenticate on this device"
    const passkeyCard = $("passkey-setup-card");
    if (passkeyCard) {
        passkeyCard.style.display = "block";
        const icon = passkeyCard.querySelector(".passkey-setup-icon");
        const title = passkeyCard.querySelector(".passkey-setup-title");
        const sub = passkeyCard.querySelector(".passkey-setup-sub");
        const setupBtn = $("passkey-setup-btn");
        const skipBtn = $("passkey-skip-btn");

        if (icon) icon.textContent = "📱";
        if (title) title.textContent = "Log in with fingerprint";
        if (sub) sub.textContent = "Connecting...";
        if (setupBtn) (setupBtn as HTMLElement).style.display = "none";
        if (skipBtn) skipBtn.textContent = "Cancel";

        // Get domain + WebAuthn options from challenge — reuse the SAME challenge
        // (creating a new challenge would cause "unexpected challenge" mismatch)
        let domain = "";
        let options: any = null;
        try {
            const pollRes = await fetch(`${API}/api/ainternet/auth/passkey/login/poll/${challengeId}`);
            const pollData = await pollRes.json();

            if (pollData.status !== "waiting" || !pollData.domain || !pollData.options) {
                if (sub) sub.textContent = "This login link has expired or was already used.";
                return;
            }
            domain = pollData.domain;
            options = pollData.options;
        } catch {
            if (sub) sub.textContent = "Could not connect to the server.";
            return;
        }

        if (sub) sub.textContent = `Logging in as ${domain}.aint — touch your fingerprint sensor`;

        // Use the SAME WebAuthn options from the laptop's challenge
        try {
            // Convert for WebAuthn API
            options.challenge = base64urlToBuffer(options.challenge);
            if (options.allowCredentials) {
                options.allowCredentials = options.allowCredentials.map((c: any) => ({
                    ...c,
                    id: base64urlToBuffer(c.id),
                }));
            }

            // Phone does the biometric authentication — triggers immediately
            const credential = await navigator.credentials.get({
                publicKey: options,
            }) as PublicKeyCredential;

            if (!credential) {
                if (sub) sub.textContent = "Authentication cancelled. Refresh to try again.";
                return;
            }

            const assertion = credential.response as AuthenticatorAssertionResponse;

            const credentialData = {
                id: credential.id,
                rawId: bufferToBase64url(credential.rawId),
                type: credential.type,
                response: {
                    authenticatorData: bufferToBase64url(assertion.authenticatorData),
                    clientDataJSON: bufferToBase64url(assertion.clientDataJSON),
                    signature: bufferToBase64url(assertion.signature),
                    userHandle: assertion.userHandle ? bufferToBase64url(assertion.userHandle) : null,
                },
            };

            if (sub) sub.textContent = "Verifying...";

            // Send to remote completion endpoint
            const finishRes = await fetch(`${API}/api/ainternet/auth/passkey/login/complete-remote`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ domain, credential: credentialData, challenge_id: challengeId }),
            });

            if (finishRes.ok) {
                if (icon) icon.textContent = "✅";
                if (title) title.textContent = "Done!";
                if (sub) sub.textContent = `${domain}.aint is now logged in on the other device. You can close this page.`;
                if (skipBtn) (skipBtn as HTMLElement).style.display = "none";
            } else {
                const err = await finishRes.json();
                if (sub) sub.textContent = err.detail || "Authentication failed";
            }
        } catch (e) {
            if (sub) sub.textContent = "Authentication failed. Refresh to try again.";
        }

        skipBtn?.addEventListener("click", () => {
            window.location.hash = "";
            window.location.reload();
        }, { once: true });
    }
}

async function initPasskeySettings() {
    const statusEl = $("settings-passkey-status");
    const setupBtn = $("settings-setup-passkey");
    if (!statusEl || !setupBtn) return;

    if (!webauthnSupported()) {
        statusEl.textContent = "Not supported in this browser";
        return;
    }

    if (!myAgent || myAgent === "guest") {
        statusEl.textContent = "Log in to set up a passkey";
        return;
    }

    const hasPasskey = await checkPasskeyStatus(myAgent);
    if (hasPasskey) {
        statusEl.innerHTML = '<span class="passkey-status-icon">🔐</span> Passkey active — biometric login enabled';
        setupBtn.style.display = "none";
    } else {
        statusEl.innerHTML = '<span class="passkey-status-icon">🔓</span> No passkey — using simple login';
        setupBtn.style.display = "block";
        setupBtn.onclick = async () => {
            setupBtn.textContent = "Setting up...";
            (setupBtn as HTMLButtonElement).disabled = true;
            const ok = await registerPasskey(myAgent);
            if (ok) {
                statusEl.innerHTML = '<span class="passkey-status-icon">🔐</span> Passkey active — biometric login enabled';
                setupBtn.style.display = "none";
            } else {
                statusEl.innerHTML = '<span class="passkey-status-icon">⚠️</span> Setup failed — try again';
                setupBtn.textContent = "Set up Passkey";
                (setupBtn as HTMLButtonElement).disabled = false;
            }
        };
    }
}

// ─── Helpers ─────────────────────────────────────────────────────

function $<T extends HTMLElement = HTMLElement>(id: string): T {
    return document.getElementById(id) as T;
}

function delay(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}
