// src/environment/hand.js
/**
 * EnvironmentHand - 3D Bat Controller & Computer Vision Tracking Client
 * ====================================================================
 * Connects the Babylon.js 3D bat to the Python YOLOv8 pose tracking backend.
 * 
 * Supports:
 * - In-browser webcam capture via navigator.mediaDevices.getUserMedia()
 * - Non-overlapping binary JPEG frame transmission over WebSocket
 * - Dynamic WebSocket URL resolution (local ws:// or cloud wss:// via VisionConfig)
 * - Seamless fallback to keyboard controls (WASD / Arrows) when camera is off or server unavailable
 * - Robust coordinate unpacking safeguarding against null/undefined coordinate corruption
 * - Clean camera track stopping on teardown or page navigation
 */

import { VisionConfig, getBackendWebSocketUrl, isCloudBackend } from '../config/vision.config.js?v=93';

export default class EnvironmentHand {
    constructor(scene) {
        this.scene = scene;
        this.handGroup = null;
        this.socket = null;
        this.trackerVisual = null;

        // Position coordinates (normalised 0 to 1)
        this.targetX = 0.5;
        this.targetY = 0.5;
        this.currentX = 0.5;
        this.currentY = 0.5;

        // Body landmark tracking (normalised 0 to 1)
        this.targetLS = { x: 0.5, y: 0.5 };
        this.targetRS = { x: 0.5, y: 0.5 };
        this.targetLW = { x: 0.5, y: 0.5 };
        this.targetRW = { x: 0.5, y: 0.5 };
        this.currentLS = { x: 0.5, y: 0.5 };
        this.currentRS = { x: 0.5, y: 0.5 };
        this.currentLW = { x: 0.5, y: 0.5 };
        this.currentRW = { x: 0.5, y: 0.5 };

        // Shot direction calculation
        this.swingHistory = [];
        this.shotVector = new BABYLON.Vector3(0, 0, -1);

        // DEBUG FLAG
        this.DEBUG_SHOT_DIRECTION = true;

        // Swing speed + direction tracking
        this.prevWorldX = null;
        this.prevWorldY = null;
        this.trackerSpeed = 0;       // scalar speed from WebSocket (normalised coords/sec)
        this.trackerVX    = 0;       // signed X velocity from WebSocket
        this.trackerVY    = 0;       // signed Y velocity from WebSocket
        this.swingSpeed   = 0;       // smoothed 0-1 swing power (magnitude)
        this.swingVX      = 0;       // signed world-unit/sec X velocity at bat
        this.swingVY      = 0;       // signed world-unit/sec Y velocity at bat (neg = down = forward)
        this.swingSpeedDecay = 0.88; // how fast speed magnitude fades (calibrated to a challenging sweet spot)

        // SWING SPEED THRESHOLDS (world units/sec)
        this.SWING_SLOW_MAX = 0.5;   // below this → 1/2 runs territory
        this.SWING_FAST_MIN = 2.5;   // above this → boundary territory

        // Snappy, highly responsive tracking factor
        this.lerpFactor = 0.45;

        // BALANCED AND DEEPER VERTICAL BOUNDS
        this.bounds = {
            minX: -3.0,
            maxX: 3.0,
            minY: -1.2,
            maxY: 3.8
        };

        // Keyboard controls & mode state
        this.keyboardMode = true; // Default to keyboard until camera is explicitly activated
        this.keyState = {};
        this.connectionStatus = "disconnected";
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 10;
        this.reconnectTimer = null;

        // Browser Webcam Streaming Pipeline
        this.mediaStream = null;
        this.videoElement = null;
        this.captureCanvas = null;
        this.captureCtx = null;
        this.isCameraActive = false;
        this.isEncoding = false;        // Mutex flag preventing overlapping canvas.toBlob operations
        this.lastFrameTime = 0;
        this.captureTimer = null;
        this.cameraToggleBtn = null;
    }

    setup() {
        // Locate webcam corner overlay element in DOM
        this.videoElement = document.getElementById("webcamOverlay");
        if (this.videoElement) {
            this.videoElement.style.display = "none"; // Hide initially until camera enabled
        }

        // Initialize offscreen canvas for frame capture and JPEG encoding
        this.captureCanvas = document.createElement("canvas");
        this.captureCanvas.width = VisionConfig.CAPTURE_WIDTH || 320;
        this.captureCanvas.height = VisionConfig.CAPTURE_HEIGHT || 240;
        this.captureCtx = this.captureCanvas.getContext("2d", { willReadFrequently: false });

        // Create Hand Anchor TransformNode
        this.handGroup = new BABYLON.TransformNode("handGroup Anchor", this.scene);

        this.trackerVisual = BABYLON.MeshBuilder.CreateSphere("trackerVisual", { diameter: 0.8 }, this.scene);
        this.trackerVisual.parent = this.handGroup;
        this.trackerVisual.isVisible = false;

        const trackingMat = new BABYLON.StandardMaterial("trackingMat", this.scene);
        trackingMat.diffuseColor = new BABYLON.Color3(0, 1, 0);
        trackingMat.emissiveColor = new BABYLON.Color3(0, 0.4, 0);
        this.trackerVisual.material = trackingMat;

        this.handGroup.position = new BABYLON.Vector3(0, 1.2, 7.4);

        // --- DEBUG VISUALIZATION ---
        if (this.DEBUG_SHOT_DIRECTION) {
            this.debugArrow = BABYLON.MeshBuilder.CreateLines("debugArrow", { points: [BABYLON.Vector3.Zero(), new BABYLON.Vector3(0, 0, -1)] }, this.scene);
            this.debugArrow.parent = this.handGroup;
            this.debugArrow.color = new BABYLON.Color3(1, 0, 0); // Red arrow

            this.debugOverlay = document.createElement("div");
            this.debugOverlay.style.position = "absolute";
            this.debugOverlay.style.top = "10px";
            this.debugOverlay.style.right = "10px";
            this.debugOverlay.style.background = "rgba(0,0,0,0.7)";
            this.debugOverlay.style.color = "lime";
            this.debugOverlay.style.padding = "10px";
            this.debugOverlay.style.fontFamily = "monospace";
            this.debugOverlay.style.zIndex = "1000";
            document.body.appendChild(this.debugOverlay);
        }

        // Setup keyboard controls
        this.setupKeyboardControls();

        // Create UI Camera Toggle Button in the HUD
        this.createCameraToggleButton();

        // Initial status banner
        this.showStatusIndicator("CAMERA NOT ENABLED", "gray");

        // Clean up camera tracks on tab close or page navigation
        window.addEventListener("beforeunload", () => this.stopCamera());
        window.addEventListener("pagehide", () => this.stopCamera());

        // Auto-request camera if explicitly configured
        if (VisionConfig.AUTO_REQUEST_CAMERA) {
            this.enableCamera();
        }

        // Register render loop updates
        this.scene.onBeforeRenderObservable.add(() => {
            this.updateFramePosition();
        });

        return this.handGroup;
    }

    createCameraToggleButton() {
        if (document.getElementById("cameraToggleBtn")) return;

        const btn = document.createElement("button");
        btn.id = "cameraToggleBtn";
        btn.innerText = "🖐️ Enable Camera";
        btn.style.position = "fixed";
        btn.style.top = "305px";
        btn.style.left = "20px";
        btn.style.width = "240px";
        btn.style.boxSizing = "border-box";
        btn.style.padding = "10px 16px";
        btn.style.backgroundColor = "#051641";
        btn.style.color = "#ffffff";
        btn.style.border = "2px solid #00ff00";
        btn.style.borderRadius = "8px";
        btn.style.cursor = "pointer";
        btn.style.fontSize = "14px";
        btn.style.fontWeight = "bold";
        btn.style.zIndex = "10001";
        btn.style.boxShadow = "0 4px 15px rgba(0, 255, 0, 0.25)";
        btn.style.transition = "all 0.2s ease";
        btn.style.textAlign = "center";
        btn.style.userSelect = "none";

        btn.onmouseenter = () => {
            btn.style.transform = "scale(1.03)";
            btn.style.boxShadow = "0 0 15px rgba(0, 255, 0, 0.6)";
        };
        btn.onmouseleave = () => {
            btn.style.transform = "scale(1.0)";
            btn.style.boxShadow = "0 4px 15px rgba(0, 255, 0, 0.25)";
        };

        btn.onclick = () => {
            this.toggleCamera();
        };

        document.body.appendChild(btn);
        this.cameraToggleBtn = btn;
    }

    toggleCamera() {
        if (this.isCameraActive) {
            this.stopCamera();
        } else {
            this.enableCamera();
        }
    }

    async enableCamera() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            console.warn("navigator.mediaDevices.getUserMedia not supported in this browser.");
            this.keyboardMode = true;
            this.showStatusIndicator("KEYBOARD MODE (Camera unsupported)", "red");
            return;
        }

        this.showStatusIndicator("REQUESTING CAMERA...", "orange");

        try {
            const constraints = {
                video: {
                    width: { ideal: VisionConfig.CAPTURE_WIDTH || 320 },
                    height: { ideal: VisionConfig.CAPTURE_HEIGHT || 240 },
                    frameRate: { ideal: VisionConfig.CAPTURE_FPS || 18, max: 24 }
                },
                audio: false
            };

            const stream = await navigator.mediaDevices.getUserMedia(constraints);
            this.mediaStream = stream;

            if (this.videoElement) {
                this.videoElement.srcObject = stream;
                this.videoElement.style.display = "block";
            }

            this.isCameraActive = true;
            if (this.cameraToggleBtn) {
                this.cameraToggleBtn.innerText = "⌨️ Switch to Keyboard";
                this.cameraToggleBtn.style.border = "2px solid #ffaa00";
            }

            // Connect WebSocket backend
            this.connectToTracker();

        } catch (err) {
            console.warn("Camera access denied or failed:", err);
            this.isCameraActive = false;
            this.keyboardMode = true;
            this.showStatusIndicator("KEYBOARD MODE (Camera Denied)", "red");

            if (this.cameraToggleBtn) {
                this.cameraToggleBtn.innerText = "🖐️ Enable Camera";
                this.cameraToggleBtn.style.border = "2px solid #00ff00";
            }
        }
    }

    stopCamera() {
        this.isCameraActive = false;

        // Cancel frame capture timer
        if (this.captureTimer) {
            clearTimeout(this.captureTimer);
            this.captureTimer = null;
        }
        this.isEncoding = false;

        // Stop all media tracks to release hardware camera
        if (this.mediaStream) {
            this.mediaStream.getTracks().forEach(track => {
                try {
                    track.stop();
                } catch (e) {
                    // Ignore track stopping errors
                }
            });
            this.mediaStream = null;
        }

        if (this.videoElement) {
            this.videoElement.srcObject = null;
            this.videoElement.style.display = "none";
        }

        // Close WebSocket connection
        if (this.socket) {
            try {
                this.socket.close();
            } catch (e) {
                // Ignore closing errors
            }
            this.socket = null;
        }

        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }

        this.keyboardMode = true;

        if (this.cameraToggleBtn) {
            this.cameraToggleBtn.innerText = "🖐️ Enable Camera";
            this.cameraToggleBtn.style.border = "2px solid #00ff00";
        }

        this.showStatusIndicator("KEYBOARD MODE", "cyan");
    }

    setupKeyboardControls() {
        window.addEventListener("keydown", (e) => {
            this.keyState[e.key.toLowerCase()] = true;
        });

        window.addEventListener("keyup", (e) => {
            this.keyState[e.key.toLowerCase()] = false;
        });
    }

    connectToTracker() {
        const wsURL = getBackendWebSocketUrl();
        const isCloud = isCloudBackend();

        // Guard against unconfigured placeholder
        if (wsURL.includes("YOUR_RAILWAY_DOMAIN_HERE")) {
            console.warn("Railway backend domain not yet configured in src/config/vision.config.js");
            this.showStatusIndicator("CONFIG NEEDED (Set Railway URL in vision.config.js)", "orange");
            this.keyboardMode = true;
            return;
        }

        const connectLabel = isCloud ? "CONNECTING TO CLOUD..." : "CONNECTING TO SERVER...";
        this.showStatusIndicator(connectLabel, "cyan");

        try {
            if (this.socket) {
                try { this.socket.close(); } catch (e) {}
            }

            console.log(`[Vision] Connecting to WebSocket backend: ${wsURL} (cloud=${isCloud}, forceCloud=${VisionConfig.FORCE_CLOUD_VISION})`);
            this.socket = new WebSocket(wsURL);
            this.socket.binaryType = "blob";
            this.connectionStatus = "connecting";

            this.socket.onopen = () => {
                this.connectionStatus = "connected";
                this.reconnectAttempts = 0;
                this.keyboardMode = false;

                const activeLabel = isCloud ? "✅ CLOUD VISION ACTIVE" : "✅ WEBCAM TRACKING ACTIVE";
                this.showStatusIndicator(activeLabel, "green");

                // Start non-overlapping frame capture loop
                this.startFrameCaptureLoop();
            };

            this.socket.onmessage = (event) => {
                try {
                    const data = JSON.parse(event.data);

                    // Safely update coordinates without overwriting with null/undefined
                    if (data.x !== undefined && data.x !== null && data.y !== undefined && data.y !== null) {
                        this.targetX = data.x;
                        this.targetY = data.y;
                    }

                    // Safely unpack landmark targets
                    if (data.ls && Array.isArray(data.ls) && data.ls.length >= 2) {
                        this.targetLS = { x: data.ls[0], y: data.ls[1] };
                    }
                    if (data.rs && Array.isArray(data.rs) && data.rs.length >= 2) {
                        this.targetRS = { x: data.rs[0], y: data.rs[1] };
                    }
                    if (data.lw && Array.isArray(data.lw) && data.lw.length >= 2) {
                        this.targetLW = { x: data.lw[0], y: data.lw[1] };
                    }
                    if (data.rw && Array.isArray(data.rw) && data.rw.length >= 2) {
                        this.targetRW = { x: data.rw[0], y: data.rw[1] };
                    }
                    
                    // Unpack speed & velocity vectors
                    if (data.speed !== undefined && data.speed !== null) this.trackerSpeed = data.speed;
                    if (data.vx !== undefined && data.vx !== null) this.trackerVX = data.vx;
                    if (data.vy !== undefined && data.vy !== null) this.trackerVY = data.vy;

                } catch (err) { 
                    console.debug("Non-JSON or error unpacking packet:", err); 
                }
            };

            this.socket.onerror = (error) => {
                console.error("WebSocket error:", error);
                this.connectionStatus = "error";
                if (navigator.brave && wsURL.includes("localhost")) {
                    console.warn("Brave Browser detected! Localhost WebSockets may be blocked by default. Toggle Shields OFF for localhost if connection fails.");
                }
            };

            this.socket.onclose = () => { 
                this.connectionStatus = "disconnected";
                this.keyboardMode = true;
                this.showStatusIndicator("CONNECTION LOST (Keyboard Mode)", "red");
                
                // Stop transmission loop while disconnected
                if (this.captureTimer) {
                    clearTimeout(this.captureTimer);
                    this.captureTimer = null;
                }

                // If camera is still marked active, attempt exponential backoff reconnection
                if (this.isCameraActive && this.reconnectAttempts < this.maxReconnectAttempts) {
                    this.reconnectAttempts++;
                    const delay = Math.min(1000 * Math.pow(1.8, this.reconnectAttempts), 15000);
                    this.reconnectTimer = setTimeout(() => {
                        if (this.isCameraActive) {
                            this.connectToTracker();
                        }
                    }, delay);
                } else if (this.reconnectAttempts >= this.maxReconnectAttempts) {
                    this.showStatusIndicator("SERVER UNAVAILABLE (Keyboard Mode)", "red");
                }
            };

        } catch (err) {
            console.error("Failed to initialize WebSocket:", err);
            this.keyboardMode = true;
            this.showStatusIndicator("KEYBOARD MODE", "gray");
        }
    }

    startFrameCaptureLoop() {
        if (this.captureTimer) {
            clearTimeout(this.captureTimer);
            this.captureTimer = null;
        }

        const targetFps = VisionConfig.CAPTURE_FPS || 18;
        const frameIntervalMs = 1000 / targetFps;

        const captureFrame = async () => {
            if (!this.isCameraActive) return;

            const now = performance.now();
            const elapsed = now - this.lastFrameTime;

            // Only capture if interval elapsed, previous encoding finished, and socket is open
            if (elapsed >= frameIntervalMs && !this.isEncoding) {
                if (this.socket && this.socket.readyState === WebSocket.OPEN && this.videoElement && this.videoElement.readyState >= 2) {
                    this.isEncoding = true;
                    try {
                        this.captureCtx.drawImage(
                            this.videoElement,
                            0,
                            0,
                            this.captureCanvas.width,
                            this.captureCanvas.height
                        );

                        await new Promise((resolve) => {
                            this.captureCanvas.toBlob(
                                (blob) => {
                                    try {
                                        if (blob && this.socket && this.socket.readyState === WebSocket.OPEN) {
                                            this.socket.send(blob);
                                            this.lastFrameTime = performance.now();
                                        }
                                    } catch (sendErr) {
                                        console.warn("WebSocket send frame failure:", sendErr);
                                    } finally {
                                        resolve();
                                    }
                                },
                                'image/jpeg',
                                VisionConfig.JPEG_QUALITY || 0.65
                            );
                        });
                    } catch (drawErr) {
                        console.warn("Canvas capture error:", drawErr);
                    } finally {
                        this.isEncoding = false;
                    }
                }
            }

            // Reschedule next tick cleanly without overlapping asynchronous executions
            if (this.isCameraActive && this.connectionStatus === "connected") {
                this.captureTimer = setTimeout(captureFrame, 12);
            }
        };

        this.captureTimer = setTimeout(captureFrame, 20);
    }

    updateFramePosition() {
        if (!this.handGroup) return;

        // Handle keyboard input if camera tracking unavailable or disabled
        if (this.keyboardMode) {
            const keySpeed = 0.03;
            if (this.keyState['w'] || this.keyState['arrowup']) this.currentY += keySpeed;
            if (this.keyState['s'] || this.keyState['arrowdown']) this.currentY -= keySpeed;
            if (this.keyState['a'] || this.keyState['arrowleft']) this.currentX -= keySpeed;
            if (this.keyState['d'] || this.keyState['arrowright']) this.currentX += keySpeed;

            // Clamp to [0, 1]
            this.currentX = Math.max(0, Math.min(1, this.currentX));
            this.currentY = Math.max(0, Math.min(1, this.currentY));
        } else {
            // Normal webcam tracking with smoothing
            this.currentX += (this.targetX - this.currentX) * this.lerpFactor;
            this.currentY += (this.targetY - this.currentY) * this.lerpFactor;
        }

        // Smooth landmark targets
        if (!this.keyboardMode) {
            this.currentLS.x += (this.targetLS.x - this.currentLS.x) * this.lerpFactor;
            this.currentLS.y += (this.targetLS.y - this.currentLS.y) * this.lerpFactor;
            this.currentRS.x += (this.targetRS.x - this.currentRS.x) * this.lerpFactor;
            this.currentRS.y += (this.targetRS.y - this.currentRS.y) * this.lerpFactor;
        }

        // Horizontal and vertical world bounds mapping
        const calculatedX = this.bounds.minX + (this.currentX * (this.bounds.maxX - this.bounds.minX));
        let calculatedY = this.bounds.maxY - (this.currentY * (this.bounds.maxY - this.bounds.minY));

        // CLAMPING: Ensure bat doesn't clip into ground
        calculatedY = Math.max(0.1, calculatedY);

        // --- BAT OFFSET MAPPING ---
        const batX = calculatedX;
        const batY = Math.max(0.1, calculatedY - 0.7); // Bat is 0.7m below hands
        const batZ = 7.0; // Bat extends 0.4m forward from the crease (7.4)

        this.handGroup.position.x = batX;
        this.handGroup.position.y = batY;
        this.handGroup.position.z = batZ;

        // --- BODY-RELATIVE SWING VECTOR COMPUTATION ---
        if (!this.keyboardMode) {
            const shoulderCenterX = (this.currentLS.x + this.currentRS.x) / 2;
            const shoulderCenterY = (this.currentLS.y + this.currentRS.y) / 2;

            const relativeX = this.currentX - shoulderCenterX;
            const relativeY = this.currentY - shoulderCenterY;

            this.swingHistory.push({ x: relativeX, y: relativeY, time: performance.now() });
            if (this.swingHistory.length > 15) {
                this.swingHistory.shift();
            }

            if (this.swingHistory.length > 5) {
                const start = this.swingHistory[0];
                const end = this.swingHistory[this.swingHistory.length - 1];
                const dx = end.x - start.x;
                const dy = end.y - start.y;
                
                const distance = Math.sqrt(dx * dx + dy * dy);
                if (distance > 0.015) { // Dead-zone filter for micro-jitters
                    const forwardComponent = Math.max(0, dy); // downward swing = forward hit in cricket
                    const horizontalComponent = dx;

                    let vectorZ = -forwardComponent;
                    let vectorX = horizontalComponent * 7.0;

                    if (Math.abs(vectorX) > forwardComponent * 0.4) {
                        vectorZ *= 0.2; 
                    }

                    if (vectorZ === 0 && Math.abs(vectorX) > 0) vectorZ = -0.1;

                    const newVector = new BABYLON.Vector3(vectorX, 0, vectorZ);
                    if (newVector.length() > 0) {
                        newVector.normalize();
                        this.shotVector = BABYLON.Vector3.Lerp(this.shotVector, newVector, 0.4);
                    }
                }
            }
        }

        // --- SWING MAGNITUDE COMPUTATION (For Power) ---
        if (this.prevWorldX !== null) {
            const dxWorld = batX - this.prevWorldX;
            const dyWorld = batY - this.prevWorldY;

            const FPS_EST = 60;
            const LEVER_MULTIPLIER = 1.8; 
            const wVX = dxWorld * FPS_EST * LEVER_MULTIPLIER;
            const wVY = dyWorld * FPS_EST * LEVER_MULTIPLIER;

            let rawSpeed;
            if (!this.keyboardMode) {
                rawSpeed = this.trackerSpeed * 5.5 * LEVER_MULTIPLIER;
            } else {
                rawSpeed = Math.sqrt(wVX * wVX + wVY * wVY);
            }

            this.swingSpeed = Math.max(
                Math.min(1.0, rawSpeed / this.SWING_FAST_MIN),
                this.swingSpeed * this.swingSpeedDecay
            );
        }

        this.prevWorldX = batX;
        this.prevWorldY = batY;

        // Expose parameters on handGroup for ball.js collision detection
        this.handGroup.swingSpeed = this.swingSpeed;  // 0-1 magnitude
        this.handGroup.shotVector = this.shotVector;  // normalized 3D BABYLON.Vector3

        // --- DEBUG VISUALIZATION UPDATE ---
        if (this.DEBUG_SHOT_DIRECTION && this.debugOverlay && this.shotVector) {
            this.debugOverlay.innerHTML = `
                <b>SHOT DIRECTION DEBUG</b><br>
                Mode: ${this.keyboardMode ? "⌨️ KEYBOARD" : "🖐️ CAMERA VISION"}<br>
                Vector X: ${this.shotVector.x.toFixed(2)}<br>
                Vector Z: ${this.shotVector.z.toFixed(2)}<br>
                Power: ${this.swingSpeed.toFixed(2)}<br>
                Rel Wrist X: ${(this.swingHistory.length > 0 ? this.swingHistory[this.swingHistory.length-1].x : 0).toFixed(2)}
            `;
            const points = [BABYLON.Vector3.Zero(), this.shotVector.scale(2.0)];
            this.debugArrow = BABYLON.MeshBuilder.CreateLines("debugArrow", { points: points, instance: this.debugArrow });
        }
    }

    showStatusIndicator(message, theme = "green") {
        let statusIndicator = document.getElementById("connectionStatus");
        
        if (!statusIndicator) {
            statusIndicator = document.createElement("div");
            statusIndicator.id = "connectionStatus";
            statusIndicator.style.position = "fixed";
            statusIndicator.style.top = "358px";
            statusIndicator.style.left = "20px";
            statusIndicator.style.width = "240px";
            statusIndicator.style.boxSizing = "border-box";
            statusIndicator.style.padding = "8px 14px";
            statusIndicator.style.backgroundColor = "rgba(10, 20, 40, 0.95)";
            statusIndicator.style.color = "#00FF00";
            statusIndicator.style.fontFamily = "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif";
            statusIndicator.style.fontSize = "12px";
            statusIndicator.style.fontWeight = "bold";
            statusIndicator.style.borderRadius = "5px";
            statusIndicator.style.borderLeft = "4px solid #00FF00";
            statusIndicator.style.zIndex = "10001";
            statusIndicator.style.textAlign = "center";
            statusIndicator.style.pointerEvents = "none";
            document.body.appendChild(statusIndicator);
        }

        // Apply theme color
        let colorCode = "#00FF00";
        if (theme === "red") colorCode = "#ff4444";
        else if (theme === "orange") colorCode = "#ffaa00";
        else if (theme === "cyan") colorCode = "#00ddff";
        else if (theme === "gray") colorCode = "#88aacc";

        statusIndicator.style.color = colorCode;
        statusIndicator.style.borderLeft = `4px solid ${colorCode}`;
        statusIndicator.style.display = "block";
        statusIndicator.innerText = message;
    }
}
