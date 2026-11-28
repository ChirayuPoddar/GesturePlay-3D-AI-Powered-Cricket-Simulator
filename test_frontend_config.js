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

// Test 2: Localhost URL resolution
global.window = {
    location: {
        hostname: "localhost",
        protocol: "http:"
    }
};
let localUrl = getBackendWebSocketUrl();
assert.strictEqual(localUrl, "ws://localhost:8765", "Localhost on http: should use ws://localhost:8765");
assert.strictEqual(isCloudBackend(), false, "Localhost should not be detected as cloud backend");
console.log("✓ Test 2 Passed: Localhost ws:// resolution verified");

// Test 3: Localhost on HTTPS resolution
global.window.location.protocol = "https:";
let localHttpsUrl = getBackendWebSocketUrl();
assert.strictEqual(localHttpsUrl, "wss://localhost:8765", "Localhost on https: should use wss://localhost:8765");
console.log("✓ Test 3 Passed: Localhost wss:// resolution verified");

// Test 4: Production Railway Domain resolution
global.window.location.hostname = "cricket-game.vercel.app";
VisionConfig.RAILWAY_DOMAIN = "cricket-vision-prod.up.railway.app";
let prodUrl = getBackendWebSocketUrl();
assert.strictEqual(prodUrl, "wss://cricket-vision-prod.up.railway.app", "Production hostname should resolve to wss://<domain>");
assert.strictEqual(isCloudBackend(), true, "Production domain should be detected as cloud backend");
console.log("✓ Test 4 Passed: Production Railway domain resolution verified");

// Test 5: Strip accidental protocol prefixes from RAILWAY_DOMAIN
VisionConfig.RAILWAY_DOMAIN = "https://my-app.up.railway.app/";
let cleanedUrl = getBackendWebSocketUrl();
assert.strictEqual(cleanedUrl, "wss://my-app.up.railway.app", "Should strip protocol prefixes and trailing slashes");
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

console.log("\nAll 8 Frontend Configuration tests passed successfully! 🎉");
