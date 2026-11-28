// test_frontend_config.js
import assert from 'node:assert';
import { VisionConfig, getBackendWebSocketUrl, isCloudBackend } from './src/config/vision.config.js';

console.log("Running Frontend Configuration Tests...\n");

// Test 1: Default configuration values
assert.strictEqual(VisionConfig.CAPTURE_WIDTH, 320, "Capture width should be 320");
assert.strictEqual(VisionConfig.CAPTURE_HEIGHT, 240, "Capture height should be 240");
assert.ok(VisionConfig.CAPTURE_FPS >= 15 && VisionConfig.CAPTURE_FPS <= 20, "FPS should be in 15-20 range");
assert.strictEqual(VisionConfig.AUTO_REQUEST_CAMERA, false, "Auto request camera should default to false");
console.log("✓ Test 1 Passed: Default configuration values verified");

// Test 2: Localhost URL resolution when FORCE_CLOUD_VISION is false
const initialForceCloud = VisionConfig.FORCE_CLOUD_VISION;
VisionConfig.FORCE_CLOUD_VISION = false;
global.window = {
    location: {
        hostname: "localhost",
        protocol: "http:"
    }
};
let localUrl = getBackendWebSocketUrl();
assert.strictEqual(localUrl, "ws://localhost:8765", "Localhost on http: with FORCE_CLOUD_VISION=false should use ws://localhost:8765");
assert.strictEqual(isCloudBackend(), false, "Localhost should not be detected as cloud backend");
console.log("✓ Test 2 Passed: Localhost ws:// resolution (FORCE_CLOUD_VISION=false) verified");

// Test 3: Localhost on HTTPS resolution when FORCE_CLOUD_VISION is false
global.window.location.protocol = "https:";
let localHttpsUrl = getBackendWebSocketUrl();
assert.strictEqual(localHttpsUrl, "wss://localhost:8765", "Localhost on https: with FORCE_CLOUD_VISION=false should use wss://localhost:8765");
console.log("✓ Test 3 Passed: Localhost wss:// resolution (FORCE_CLOUD_VISION=false) verified");

// Test 3b: Localhost with FORCE_CLOUD_VISION = true must select Railway wss:// URL
global.window.location.protocol = "http:";
VisionConfig.FORCE_CLOUD_VISION = true;
let forcedCloudUrl = getBackendWebSocketUrl();
assert.strictEqual(forcedCloudUrl, "wss://web-production-e3c4d9ae.up.railway.app", "Localhost with FORCE_CLOUD_VISION=true should resolve to Railway wss:// URL");
assert.strictEqual(isCloudBackend(), true, "Forced cloud on localhost should be detected as cloud backend");
console.log("✓ Test 3b Passed: Localhost wss:// Railway resolution (FORCE_CLOUD_VISION=true) verified");

// Test 3c: Runtime window.FORCE_CLOUD_VISION = true override on localhost
VisionConfig.FORCE_CLOUD_VISION = false;
global.window.FORCE_CLOUD_VISION = true;
let windowForcedCloudUrl = getBackendWebSocketUrl();
assert.strictEqual(windowForcedCloudUrl, "wss://web-production-e3c4d9ae.up.railway.app", "window.FORCE_CLOUD_VISION=true on localhost should resolve to Railway wss:// URL");
delete global.window.FORCE_CLOUD_VISION;
console.log("✓ Test 3c Passed: Runtime window.FORCE_CLOUD_VISION=true override verified");

// Test 4: Live Configured Production Railway Domain resolution
global.window.location.hostname = "cricket-game.vercel.app";
assert.strictEqual(VisionConfig.RAILWAY_DOMAIN, "web-production-e3c4d9ae.up.railway.app", "RAILWAY_DOMAIN should be configured with deployed Railway domain");
let prodUrl = getBackendWebSocketUrl();
assert.strictEqual(prodUrl, "wss://web-production-e3c4d9ae.up.railway.app", "Production hostname should resolve to wss://web-production-e3c4d9ae.up.railway.app");
assert.strictEqual(isCloudBackend(), true, "Production domain should be detected as cloud backend");
console.log("✓ Test 4 Passed: Live Railway production domain wss:// resolution verified");

// Test 4b: Production Vercel domain resolution even when FORCE_CLOUD_VISION is false
VisionConfig.FORCE_CLOUD_VISION = false;
global.window.location.hostname = "cricket-game-advance.vercel.app";
let vercelUrl = getBackendWebSocketUrl();
assert.strictEqual(vercelUrl, "wss://web-production-e3c4d9ae.up.railway.app", "Vercel production hostname must resolve to Railway wss:// URL regardless of FORCE_CLOUD_VISION");
VisionConfig.FORCE_CLOUD_VISION = initialForceCloud;
console.log("✓ Test 4b Passed: Vercel production domain resolution verified with FORCE_CLOUD_VISION=false");

// Test 5: Strip accidental protocol prefixes from RAILWAY_DOMAIN
const originalDomain = VisionConfig.RAILWAY_DOMAIN;
VisionConfig.RAILWAY_DOMAIN = "https://my-app.up.railway.app/";
let cleanedUrl = getBackendWebSocketUrl();
assert.strictEqual(cleanedUrl, "wss://my-app.up.railway.app", "Should strip protocol prefixes and trailing slashes");
VisionConfig.RAILWAY_DOMAIN = originalDomain;
console.log("✓ Test 5 Passed: Protocol prefix stripping verified");

// Test 6: Explicit PRODUCTION_WS_URL override
VisionConfig.PRODUCTION_WS_URL = "wss://custom-stream.backend.internal:443/ws";
let explicitUrl = getBackendWebSocketUrl();
assert.strictEqual(explicitUrl, "wss://custom-stream.backend.internal:443/ws", "Explicit URL should take precedence");
console.log("✓ Test 6 Passed: Explicit PRODUCTION_WS_URL override verified");

// Test 7: Runtime window.CRICKET_BACKEND_URL override
global.window.CRICKET_BACKEND_URL = "wss://console-debug-backend.railway.app";
let windowOverrideUrl = getBackendWebSocketUrl();
assert.strictEqual(windowOverrideUrl, "wss://console-debug-backend.railway.app", "window.CRICKET_BACKEND_URL should override all");
console.log("✓ Test 7 Passed: Runtime window override verified");

// Reset test overrides
delete global.window.CRICKET_BACKEND_URL;
VisionConfig.PRODUCTION_WS_URL = "";
VisionConfig.RAILWAY_DOMAIN = "YOUR_RAILWAY_DOMAIN_HERE";

// Test 8: Placeholder check
global.window.location.hostname = "my-hosted-site.com";
let placeholderUrl = getBackendWebSocketUrl();
assert.strictEqual(placeholderUrl, "wss://YOUR_RAILWAY_DOMAIN_HERE", "Should return placeholder if domain not set");
console.log("✓ Test 8 Passed: Placeholder return verified");

// Restore live configured Railway domain and initial FORCE_CLOUD_VISION
VisionConfig.RAILWAY_DOMAIN = "web-production-e3c4d9ae.up.railway.app";
VisionConfig.FORCE_CLOUD_VISION = initialForceCloud;

console.log("\nAll 11 Frontend Configuration tests passed successfully! 🎉");
