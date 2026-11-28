/**
 * Cricket Vision & Railway Deployment Configuration
 * ================================================
 * Central configuration for computer vision backend connections,
 * webcam frame capture resolution, transmission framerate, and endpoints.
 */

export const VisionConfig = {
    /**
     * Railway or Cloud Backend Domain
     * After deploying your backend to Railway, paste your public domain here.
     * Example: "cricket-game-production.up.railway.app"
     * 
     * NOTE: Do NOT include protocol prefixes (e.g. "https://" or "wss://").
     * The application automatically applies "wss://" in production and "ws://" in local dev.
     */
    RAILWAY_DOMAIN: "YOUR_RAILWAY_DOMAIN_HERE",

    /**
     * Optional explicit full WebSocket URL.
     * If set, this overrides RAILWAY_DOMAIN and automatic host detection.
     * Examples:
     *   - "wss://cricket-game-production.up.railway.app"
     *   - "ws://localhost:8765"
     */
    PRODUCTION_WS_URL: "",

    /**
     * Local development settings (used when running on localhost or 127.0.0.1)
     */
    LOCAL_WS_HOST: "localhost",
    LOCAL_WS_PORT: 8765,

    /**
     * Force cloud vision backend even when testing on localhost.
     * Set to true if you want to connect your local browser to your Railway backend.
     */
    FORCE_CLOUD_VISION: false,

    /**
     * Webcam frame capture settings
     */
    CAPTURE_WIDTH: 320,
    CAPTURE_HEIGHT: 240,
    CAPTURE_FPS: 18,       // 15 - 20 FPS range for smooth tracking with low network bandwidth
    JPEG_QUALITY: 0.65,    // 65% quality JPEG offers optimal pose detection accuracy with small payloads

    /**
     * Automatically request camera on game startup.
     * Defaults to false so camera permission is only requested when the user activates gesture controls.
     */
    AUTO_REQUEST_CAMERA: false,
};

/**
 * Resolves the appropriate WebSocket URL based on the environment and configuration.
 * @returns {string} The WebSocket URL (e.g. "wss://..." or "ws://...")
 */
export function getBackendWebSocketUrl() {
    // 1. Check window global override (e.g., for ad-hoc runtime testing via browser console)
    if (typeof window !== "undefined" && window.CRICKET_BACKEND_URL) {
        return window.CRICKET_BACKEND_URL;
    }

    const isLocalhost = typeof window !== "undefined" && (
        window.location.hostname === "localhost" ||
        window.location.hostname === "127.0.0.1" ||
        window.location.hostname === ""
    );

    // 2. If running locally and not forcing cloud connection, use local WebSocket server
    const forceCloud = VisionConfig.FORCE_CLOUD_VISION || 
        (typeof window !== "undefined" && Boolean(window.FORCE_CLOUD_VISION));

    if (isLocalhost && !forceCloud) {
        const protocol = (typeof window !== "undefined" && window.location.protocol === "https:") ? "wss:" : "ws:";
        return `${protocol}//${VisionConfig.LOCAL_WS_HOST}:${VisionConfig.LOCAL_WS_PORT}`;
    }

    // 3. If explicit full URL is specified, use it
    if (VisionConfig.PRODUCTION_WS_URL && VisionConfig.PRODUCTION_WS_URL.trim() !== "") {
        return VisionConfig.PRODUCTION_WS_URL.trim();
    }

    // 4. If Railway domain is configured
    if (VisionConfig.RAILWAY_DOMAIN && 
        VisionConfig.RAILWAY_DOMAIN !== "YOUR_RAILWAY_DOMAIN_HERE" && 
        VisionConfig.RAILWAY_DOMAIN.trim() !== "") {
        const domain = VisionConfig.RAILWAY_DOMAIN.replace(/^https?:\/\//, "").replace(/^wss?:\/\//, "").replace(/\/+$/, "");
        return `wss://${domain}`;
    }

    // 5. Fallback placeholder for production when domain is not yet configured
    return "wss://YOUR_RAILWAY_DOMAIN_HERE";
}

/**
 * Helper to determine if the target backend is a cloud service.
 * @returns {boolean}
 */
export function isCloudBackend() {
    const url = getBackendWebSocketUrl();
    return url.startsWith("wss://") || (!url.includes("localhost") && !url.includes("127.0.0.1"));
}
