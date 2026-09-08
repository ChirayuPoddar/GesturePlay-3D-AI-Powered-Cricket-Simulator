// src/environment/hand.js

export default class EnvironmentHand {
    constructor(scene) {
        this.scene = scene;
        this.handGroup = null;
        this.socket = null;
        this.trackerVisual = null;

        this.targetX = 0.5;
        this.targetY = 0.5;
        this.currentX = 0.5;
        this.currentY = 0.5;

        // Body landmark tracking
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
        // Calibrate: gentle push ≈ 0.5, medium swing ≈ 1.5, fast swing ≈ 2.5+
        this.SWING_SLOW_MAX = 0.5;   // below this → 1/2 runs territory
        this.SWING_FAST_MIN = 2.5;   // above this → boundary territory (easier, more responsive)

        // Snappy, highly responsive tracking factor
        this.lerpFactor = 0.45;

        // BALANCED AND DEEPER VERTICAL BOUNDS
        this.bounds = {
            minX: -3.0,
            maxX: 3.0,
            minY: -1.2,
            maxY: 3.8
        };

        // Keyboard fallback
        this.keyboardMode = false;
        this.keyState = {};
        this.connectionStatus = "disconnected";
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 10;
    }

    setup() {
        // --- WEBCAM CORNER OVERLAY ACTIVATION ENGINE ---
        const videoElement = document.getElementById("webcamOverlay");
        if (videoElement && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
            navigator.mediaDevices.getUserMedia({
                video: { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 30 } }
            })
                .then((stream) => { 
                    videoElement.srcObject = stream;
                    // console.log("Webcam access granted");
                })
                .catch((err) => { 
                    console.warn("Camera access denied, using keyboard fallback:", err);
                    this.keyboardMode = true;
                    this.showStatusIndicator("KEYBOARD MODE (Camera unavailable)");
                });
        } else {
            console.warn("getUserMedia not available, using keyboard fallback");
            this.keyboardMode = true;
        }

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

        // Setup WebSocket connection
        this.connectToTracker();

        this.scene.onBeforeRenderObservable.add(() => {
            this.updateFramePosition();
        });

        return this.handGroup;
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
        const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
        const wsURL = `${protocol}://localhost:8765`;
        
        try {
            this.socket = new WebSocket(wsURL);
            this.connectionStatus = "connecting";

            this.socket.onopen = () => { 
                // console.log("✅ Frontend connected to YOLO Server!");
                this.connectionStatus = "connected";
                this.reconnectAttempts = 0;
                this.showStatusIndicator("✅ WEBCAM TRACKING ACTIVE");
                this.keyboardMode = false;
            };

            this.socket.onmessage = (event) => {
                try {
                    const data = JSON.parse(event.data);
                    if (data.x !== undefined && data.y !== undefined) {
                        this.targetX = data.x;
                        this.targetY = data.y;
                    }
                    if (data.ls) this.targetLS = { x: data.ls[0], y: data.ls[1] };
                    if (data.rs) this.targetRS = { x: data.rs[0], y: data.rs[1] };
                    if (data.lw) this.targetLW = { x: data.lw[0], y: data.lw[1] };
                    if (data.rw) this.targetRW = { x: data.rw[0], y: data.rw[1] };
                    
                    // Read speed + signed velocity from tracker
                    if (data.speed !== undefined) this.trackerSpeed = data.speed;
                    if (data.vx    !== undefined) this.trackerVX    = data.vx;  // camera-space vx
                    if (data.vy    !== undefined) this.trackerVY    = data.vy;  // camera-space vy
                } catch (err) { 
                    console.error("Error unpacking packet:", err); 
                }
            };

            this.socket.onerror = (error) => {
                console.error("WebSocket error:", error);
                this.connectionStatus = "error";
                if (navigator.brave) {
                    this.showStatusIndicator("⛔ WEBSOCKET BLOCKED BY BRAVE SHIELDS");
                    console.warn("Brave Browser detected! Localhost WebSockets (ws://localhost:8765) are blocked by default. Click the Brave Lion icon in the address bar and toggle Shields to OFF to allow connection.");
                }
            };

            this.socket.onclose = () => { 
                this.connectionStatus = "disconnected";
                console.warn("❌ Server connection lost. Attempting reconnection...");
                this.keyboardMode = true;
                this.showStatusIndicator("⌨️ KEYBOARD MODE (Waiting for server...)");
                
                this.reconnectAttempts++;
                if (this.reconnectAttempts < this.maxReconnectAttempts) {
                    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);
                    setTimeout(() => this.connectToTracker(), delay);
                } else {
                    console.error("Max reconnection attempts reached");
                    this.showStatusIndicator("⛔ SERVER UNAVAILABLE");
                }
            };
        } catch (err) {
            console.error("Failed to create WebSocket:", err);
            this.keyboardMode = true;
            this.showStatusIndicator("⌨️ KEYBOARD MODE");
        }
    }

    updateFramePosition() {
        if (!this.handGroup) return;

        // Handle keyboard input if camera tracking unavailable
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

        // tracker.py already flips the frame (cv2.flip), so we don't need to mirror it again!
        const calculatedX = this.bounds.minX + (this.currentX * (this.bounds.maxX - this.bounds.minX));
        let calculatedY = this.bounds.maxY - (this.currentY * (this.bounds.maxY - this.bounds.minY));

        // CLAMPING: Ensure ball doesn't go underground
        calculatedY = Math.max(0.1, calculatedY);

        // --- BAT OFFSET MAPPING ---
        // The user is holding a bat, so we map the virtual collision point to the sweet spot of the bat!
        // The bat extends downwards and slightly forwards from the wrists.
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
                    // dy > 0 means wrist moved DOWN (screen Y increases downwards)
                    // Swinging down means swinging FORWARD (-Z) in cricket
                    const forwardComponent = Math.max(0, dy); // only count downward swings as forward hits
                    const horizontalComponent = dx;

                    let vectorZ = -forwardComponent;
                    
                    // EXTREME HORIZONTAL AMPLIFICATION:
                    // Increase multiplier to 7.0 so side-swings easily reach extreme Square Leg / Point.
                    let vectorX = horizontalComponent * 7.0;

                    // Dampen the forward momentum if a side-shot is detected, 
                    // allowing the ball to travel truly SQUARE instead of always diagonal.
                    if (Math.abs(vectorX) > forwardComponent * 0.4) {
                        vectorZ *= 0.2; 
                    }

                    // Fallback to straight block if swing is purely horizontal
                    if (vectorZ === 0 && Math.abs(vectorX) > 0) vectorZ = -0.1;

                    const newVector = new BABYLON.Vector3(vectorX, 0, vectorZ);
                    if (newVector.length() > 0) {
                        newVector.normalize();
                        // Smooth the vector to prevent sudden jumps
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

        // Expose everything on the handGroup so ball.js can read at contact
        this.handGroup.swingSpeed = this.swingSpeed;  // 0-1 magnitude
        this.handGroup.shotVector = this.shotVector;  // normalized 3D BABYLON.Vector3

        // --- DEBUG VISUALIZATION UPDATE ---
        if (this.DEBUG_SHOT_DIRECTION && this.debugOverlay && this.shotVector) {
            this.debugOverlay.innerHTML = `
                <b>SHOT DIRECTION DEBUG</b><br>
                Vector X: ${this.shotVector.x.toFixed(2)}<br>
                Vector Z: ${this.shotVector.z.toFixed(2)}<br>
                Power: ${this.swingSpeed.toFixed(2)}<br>
                Rel Wrist X: ${(this.swingHistory.length > 0 ? this.swingHistory[this.swingHistory.length-1].x : 0).toFixed(2)}
            `;
            const points = [BABYLON.Vector3.Zero(), this.shotVector.scale(2.0)];
            this.debugArrow = BABYLON.MeshBuilder.CreateLines("debugArrow", { points: points, instance: this.debugArrow });
        }
    }

    showStatusIndicator(message) {
        let statusIndicator = document.getElementById("connectionStatus");
        
        // Hide the "WEBCAM TRACKING ACTIVE" indicator as it's visually intrusive
        if (message.includes("WEBCAM TRACKING ACTIVE")) {
            if (statusIndicator) {
                statusIndicator.style.display = "none";
            }
            return;
        }

        if (!statusIndicator) {
            statusIndicator = document.createElement("div");
            statusIndicator.id = "connectionStatus";
            statusIndicator.style.position = "absolute";
            statusIndicator.style.top = "85px";
            statusIndicator.style.left = "20px";
            statusIndicator.style.padding = "8px 12px";
            statusIndicator.style.backgroundColor = "rgba(10, 20, 40, 0.95)";
            statusIndicator.style.color = "#00FF00";
            statusIndicator.style.fontFamily = "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif";
            statusIndicator.style.fontSize = "12px";
            statusIndicator.style.borderRadius = "5px";
            statusIndicator.style.borderLeft = "3px solid #00FF00";
            statusIndicator.style.zIndex = "999";
            statusIndicator.style.pointerEvents = "none";
            document.body.appendChild(statusIndicator);
        }
        
        statusIndicator.style.display = "block";
        statusIndicator.innerText = message;
    }
}