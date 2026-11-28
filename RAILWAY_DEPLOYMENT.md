# Cricket Game Backend - Railway Deployment Guide

This guide details how to build, test, and deploy the Cricket Vision Tracking Python backend (`app.py`) to [Railway](https://railway.app) for 24/7 cloud operation.

---

## 1. Backend Architecture

### High-Level Flow
```
+-------------------------------------------------------------+
| Browser Client                                              |
| - Captures video via navigator.mediaDevices.getUserMedia() |
| - Encodes frame to JPEG binary blob or Base64               |
| - Sends frame over WebSocket (ws:// or wss://)             |
+-------------------------------------------------------------+
                               |
                               | (WebSocket Frames)
                               v
+-------------------------------------------------------------+
| Railway Python Backend (app.py)                             |
| - Listens on 0.0.0.0:$PORT                                  |
| - Answers HTTP GET /health for Railway Healthchecks         |
| - Handles WebSocket upgrade requests for / and /ws          |
| - Decodes binary / base64 image without blocking I/O        |
| - Offloads YOLOv8 Pose inference to ThreadPoolExecutor      |
| - Extracts wrist & shoulder keypoints, calculates velocity  |
| - Tracks isolated session state per connected client        |
+-------------------------------------------------------------+
                               |
                               | (JSON Tracking Data)
                               v
+-------------------------------------------------------------+
| Browser Babylon.js Gameplay (src/environment/hand.js)       |
| - Receives {x, y, vx, vy, speed, ls, rs, lw, rw}            |
| - Lerps 3D bat coordinates in virtual stadium               |
| - Triggers ShotClassifier & collision physics               |
+-------------------------------------------------------------+
```

### Core Components
- **`app.py`**: The production entry point. Manages WebSocket connections, HTTP health check endpoints (`/health`), client session isolation, and inference threading.
- **`tracker.py`**: Backward-compatible entry point. When run locally, defaults to local webcam capture mode (`cv2.VideoCapture(0)`) so existing scripts (`start.sh`, `start.bat`) continue to function without changes.
- **`Dockerfile`**: Container specification for Railway using `python:3.11-slim`, with CPU-optimized PyTorch and headless OpenCV.
- **`railway.json`**: Railway service deployment configuration specifying the Dockerfile builder and health check parameters.

---

## 2. Required Files

| File | Purpose |
| :--- | :--- |
| `app.py` | Production WebSocket server + HTTP `/health` router + pose inference engine |
| `tracker.py` | Backward-compatible local development runner |
| `Dockerfile` | Multi-stage / optimized Railway container build recipe |
| `.dockerignore` | Prevents unnecessary local assets & caches from polluting Docker builds |
| `requirements.txt` | Python dependencies pinned with NumPy 1.x compatibility |
| `railway.json` | Railway healthcheck & deployment configuration |
| `Procfile` | Fallback process definition for Railway / PaaS (`web: python app.py`) |
| `yolov8n-pose.pt` | YOLOv8 Pose model weights (6.5 MB, tracked in repo) |
| `test_backend.py` | Automated test suite validating HTTP health checks, WebSockets, & frames |

---

## 3. Local Setup Instructions

### Prerequisites
- Python 3.10 or 3.11 recommended
- Virtual environment (`venv`)

### Installation
```bash
# 1. Create and activate a virtual environment
python3.11 -m venv venv
source venv/bin/activate  # On Windows: venv\Scripts\activate

# 2. Upgrade pip
pip install --upgrade pip

# 3. Install CPU-only PyTorch first (saves bandwidth & disk space)
pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu

# 4. Install requirements
pip install -r requirements.txt
```

### Running Locally

**Development Mode (Local Webcam Broadcast):**
```bash
python tracker.py
# or
python app.py --local-cam
```

**Production Simulation Mode (Accept Frames from Browser / WebSocket):**
```bash
python app.py --port 8765
```

---

## 4. Docker Build and Run Commands

You can build and test the exact container image that Railway will run:

```bash
# Build the Docker image
docker build -t cricket-backend:latest .

# Run the container locally (mapping port 8765)
docker run -p 8765:8765 -e PORT=8765 cricket-backend:latest

# Verify health endpoint inside the container
curl http://localhost:8765/health
```

---

## 5. Railway Deployment Instructions

### Method A: Deploy via Railway Web Dashboard (Recommended)

1. **Push your code to GitHub** (commit `app.py`, `Dockerfile`, `railway.json`, `.dockerignore`, `requirements.txt`, etc.).
2. Go to [railway.app](https://railway.app) and sign in.
3. Click **New Project** → **Deploy from GitHub repo**.
4. Select your repository: `cricket-game-Advance`.
5. Railway will automatically detect the `Dockerfile` and `railway.json`.
6. Once deployed, navigate to **Settings** → **Networking** → **Public Networking**:
   - Click **Generate Domain** (e.g. `cricket-backend-production.up.railway.app`).
7. Verify the health check:
   ```bash
   curl https://<YOUR-RAILWAY-DOMAIN>/health
   ```

### Method B: Deploy via Railway CLI

```bash
# 1. Install Railway CLI
npm i -g @railway/cli

# 2. Authenticate
railway login

# 3. Initialize and link project
railway link

# 4. Deploy current directory
railway up
```

---

## 6. Required Environment Variables

Configure these in Railway's **Variables** tab:

| Variable | Default Value | Description |
| :--- | :--- | :--- |
| `PORT` | *(Provided by Railway)* | The port Railway assigns to your service. Bound dynamically. |
| `HOST` | `0.0.0.0` | Host interface to bind (must be `0.0.0.0` for container traffic). |
| `MODEL_PATH` | `yolov8n-pose.pt` | Path to YOLOv8 Pose model weights. |
| `ALLOWED_ORIGINS` | `*` | Comma-separated list of allowed frontend origins (e.g. `https://your-game.vercel.app,https://localhost:8000`). Use `*` to allow all. |
| `ENABLE_LOCAL_WEBCAM` | `false` | Must remain `false` on Railway (containers have no `/dev/video0`). |
| `INFERENCE_WORKERS` | `2` | Number of worker threads for parallel YOLO inference off the event loop. |
| `LOG_LEVEL` | `INFO` | Logging verbosity (`DEBUG`, `INFO`, `WARNING`, `ERROR`). |
| `FLIP_HORIZONTAL` | `true` | Mirrors frame horizontally for intuitive mirror-like batting control. |
| `MAX_FRAME_SIZE` | `10485760` | Maximum WebSocket frame size in bytes (default: 10 MB). |

---

## 7. Health-Check Configuration

Railway uses the health check endpoint to determine if your service deployed successfully and is ready to receive traffic.

- **Endpoint Path**: `/health` (also supports `/ping`, `/healthz`, and `/`)
- **HTTP Method**: `GET`
- **Success HTTP Code**: `200 OK`
- **Response Format**: `application/json`
- **Sample Response**:
  ```json
  {
    "status": "healthy",
    "service": "cricket-vision-backend",
    "version": "2.0.0",
    "model_loaded": true,
    "active_connections": 1,
    "uptime_seconds": 345.2,
    "total_frames_processed": 1420,
    "inference_workers": 2,
    "local_webcam_mode": false
  }
  ```

---

## 8. WebSocket Endpoint and Message Format

### Connection URLs
- **Local Development**: `ws://localhost:8765`
- **Production (Railway)**: `wss://<YOUR-RAILWAY-DOMAIN>` (or `wss://<YOUR-RAILWAY-DOMAIN>/ws`)

### Incoming Client Message Format (Browser -> Backend)
The backend supports three formats:

1. **Binary JPEG / PNG Bytes (Recommended for lowest latency & minimal bandwidth)**:
   Send canvas snapshot directly as an `ArrayBuffer` or `Blob`.
   ```javascript
   canvas.toBlob((blob) => {
       if (socket.readyState === WebSocket.OPEN) {
           socket.send(blob);
       }
   }, 'image/jpeg', 0.6); // 60% quality JPEG is optimal for pose inference
   ```

2. **JSON with Base64 Data URL**:
   ```json
   {
     "type": "frame",
     "image": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD..."
   }
   ```

3. **Ping Heartbeat**:
   ```
   ping
   ```
   *(Backend replies with `"pong"`)*

### Outgoing Server Message Format (Backend -> Browser)
The backend returns detection data matching the schema required by `src/environment/hand.js`:

```json
{
  "detected": true,
  "x": 0.4821,
  "y": 0.6214,
  "vx": 0.1245,
  "vy": -0.0521,
  "speed": 0.1349,
  "ls": [0.412, 0.321],
  "rs": [0.615, 0.318],
  "lw": [0.4821, 0.6214],
  "rw": [0.0, 0.0]
}
```

*Note: When no player/hand is detected in the frame, the server returns `{"detected": false}` without `"x"` or `"y"` properties, preventing the frontend from resetting hand positions to null.*

---

## 9. How to Verify Deployment

1. **Verify HTTP Health Check**:
   ```bash
   curl -i https://<YOUR-RAILWAY-DOMAIN>/health
   ```
   Expected response: `HTTP/2 200` with JSON body `{"status": "healthy", ...}`.

2. **Verify WebSocket Handshake**:
   Using `wscat` or a browser console:
   ```bash
   npx wscat -c wss://<YOUR-RAILWAY-DOMAIN>
   # Type 'ping' -> receives 'pong'
   ```

3. **Run Automated Test Suite Locally**:
   ```bash
   python test_backend.py
   ```

---

## 10. Frontend Configuration & Deployment Connection

The frontend has been integrated with an in-browser camera streaming pipeline in `src/environment/hand.js` and a central configuration file at `src/config/vision.config.js`.

### How Frames Are Transmitted
1. **User Activation**: Camera permission is requested **only** when the user clicks the **`🖐️ Enable Camera`** HUD toggle or calls `enableCamera()`.
2. **Hidden Capture Canvas**: An offscreen canvas captures the current video element frame at `320x240`.
3. **Non-Overlapping Binary JPEG Transmission**:
   - Uses an asynchronous `isEncoding` mutex.
   - Converts the frame to a binary JPEG Blob via `canvas.toBlob(...)` at 65% quality.
   - Transmits the raw binary Blob over the WebSocket (`socket.binaryType = "blob"`).
   - Rate-limited to **18 FPS** (~55ms interval), avoiding network saturation and CPU starvation.
   - Automatically pauses transmission if WebSocket disconnects.
4. **Teardown & Cleanup**:
   - Clicking `⌨️ Switch to Keyboard` stops all camera tracks (`track.stop()`) and turns off the hardware camera LED.
   - `window.addEventListener('beforeunload')` and `pagehide` ensure camera tracks are released when leaving or refreshing the page.

### Configuration After Railway Deployment
After deploying your backend to Railway:
1. Open `src/config/vision.config.js`.
2. Set your Railway public domain:
   ```javascript
   export const VisionConfig = {
       RAILWAY_DOMAIN: "your-service-name.up.railway.app", // Paste your Railway domain here
       // ...
   };
   ```
3. When running in production (e.g., hosted on Vercel, Netlify, or custom domain), the frontend automatically connects via `wss://your-service-name.up.railway.app`.
4. When testing on `localhost:8000`, the frontend defaults to `ws://localhost:8765`. If you wish to connect your local frontend to the Railway cloud backend, toggle:
   ```javascript
   FORCE_CLOUD_VISION: true,
   ```
   or in your browser developer console:
   ```javascript
   window.FORCE_CLOUD_VISION = true;
   ```
