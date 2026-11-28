#!/usr/bin/env python3
"""
Cricket Vision Tracking Server - Production Backend for Railway
================================================================
Processes video frames received from browser clients via WebSocket using YOLOv8 pose
estimation, extracts hand/wrist coordinates and velocities, and returns tracking data.

Supports:
- Remote frame streaming from browser over WebSocket (Production mode)
- Optional local webcam capture for local development (--local-cam / ENABLE_LOCAL_WEBCAM)
- HTTP health checks (/health, /ping, /) for Railway and uptime monitors
- Off-thread YOLO inference to prevent blocking the async event loop
- Dynamic PORT configuration and host binding to 0.0.0.0
- Graceful shutdown, client session isolation, and frame rate smoothing
"""

import os
import sys
import time
import json
import uuid
import base64
import signal
import asyncio
import logging
import argparse
import http
from typing import Optional, Dict, Any, Tuple
from concurrent.futures import ThreadPoolExecutor

import numpy as np

# Monkeypatch torch.load to set weights_only=False by default (needed for PyTorch 2.6+ compatibility with YOLOv8)
try:
    import torch
    _original_load = torch.load
    torch.load = lambda *args, **kwargs: _original_load(*args, **{**kwargs, 'weights_only': False})
except Exception:
    pass

import cv2
import websockets

# Configure logging
LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO").upper()
logging.basicConfig(
    level=getattr(logging, LOG_LEVEL, logging.INFO),
    format='%(asctime)s [%(levelname)s] [%(name)s] %(message)s',
    datefmt='%Y-%m-%d %H:%M:%S'
)
logger = logging.getLogger("cricket-backend")

# Configuration via Environment Variables
PORT = int(os.getenv("PORT", "8765"))
HOST = os.getenv("HOST", "0.0.0.0")
MODEL_PATH = os.getenv("MODEL_PATH", "yolov8n-pose.pt")
MAX_FRAME_SIZE = int(os.getenv("MAX_FRAME_SIZE", str(10 * 1024 * 1024)))  # 10 MB limit
ALLOWED_ORIGINS = os.getenv("ALLOWED_ORIGINS", "*")
ENABLE_LOCAL_WEBCAM = os.getenv("ENABLE_LOCAL_WEBCAM", "false").lower() in ("true", "1", "yes")
INFERENCE_WORKERS = int(os.getenv("INFERENCE_WORKERS", "2"))
FLIP_HORIZONTAL = os.getenv("FLIP_HORIZONTAL", "true").lower() in ("true", "1", "yes")

# Global Server State
SERVER_START_TIME = time.time()
TOTAL_FRAMES_PROCESSED = 0


class ClientSession:
    """Tracks per-connection state for velocity and smoothing calculation."""

    def __init__(self, session_id: str, remote_addr: str):
        self.session_id = session_id
        self.remote_addr = remote_addr
        self.connected_at = time.time()
        self.prev_hand_x: Optional[float] = None
        self.prev_hand_y: Optional[float] = None
        self.prev_time: float = time.time()
        self.frames_processed = 0
        self.is_inferring = False  # Backpressure control: drop frames if inference is busy


class PoseEstimator:
    """Manages YOLOv8 pose model loading and inference."""

    def __init__(self, model_path: str):
        self.model_path = model_path
        self.model = None
        self.load_duration: float = 0.0
        self._load_model()

    def _load_model(self):
        """Loads and warms up the YOLOv8 Pose model once at startup."""
        start_t = time.time()
        if not os.path.exists(self.model_path):
            logger.warning(f"Model file not found at '{self.model_path}'. Searching parent directories...")
            base_name = os.path.basename(self.model_path)
            if os.path.exists(base_name):
                self.model_path = base_name

        logger.info(f"Loading YOLOv8 Pose model from '{self.model_path}'...")
        try:
            from ultralytics import YOLO
            self.model = YOLO(self.model_path)
            self.load_duration = time.time() - start_t
            logger.info(f"YOLOv8 Pose model loaded in {self.load_duration:.2f}s")
            
            # Warm up model with a blank frame to prevent first-request latency spike
            dummy_frame = np.zeros((320, 320, 3), dtype=np.uint8)
            self.model(dummy_frame, verbose=False)
            logger.info("YOLOv8 model warmup complete")
        except Exception as e:
            logger.error(f"Failed to initialize YOLO model: {e}", exc_info=True)
            self.model = None

    def process_frame(self, frame_bgr: np.ndarray, session: ClientSession) -> Dict[str, Any]:
        """
        Executes YOLO pose inference on a single frame and calculates hand tracking coordinates.
        Preserves exact keypoint indexes and payload format expected by Babylon.js frontend.
        """
        global TOTAL_FRAMES_PROCESSED

        if self.model is None:
            return {"error": "Model not loaded", "detected": False}

        if FLIP_HORIZONTAL:
            frame_bgr = cv2.flip(frame_bgr, 1)

        h, w = frame_bgr.shape[:2]

        try:
            results = self.model(frame_bgr, verbose=False)
        except Exception as e:
            logger.error(f"Inference error: {e}")
            return {"error": "Inference failure", "detected": False}

        hand_x: Optional[float] = None
        hand_y: Optional[float] = None
        keypoints = None

        if results and len(results) > 0 and results[0].keypoints is not None and len(results[0].keypoints) > 0:
            try:
                # Keypoints normalized in range [0, 1]
                keypoints = results[0].keypoints.xyn[0].cpu().numpy()
                
                # Check wrists: index 9 and index 10
                if len(keypoints) > 10:
                    right_wrist = keypoints[9]
                    left_wrist = keypoints[10]

                    if right_wrist[0] > 0 or right_wrist[1] > 0:
                        hand_x, hand_y = float(right_wrist[0]), float(right_wrist[1])
                    elif left_wrist[0] > 0 or left_wrist[1] > 0:
                        hand_x, hand_y = float(left_wrist[0]), float(left_wrist[1])
            except Exception as e:
                logger.error(f"Error extracting keypoints: {e}")

        # Compute velocity
        now = time.time()
        dt = now - session.prev_time
        session.prev_time = now

        vx, vy, speed = 0.0, 0.0, 0.0
        if hand_x is not None and session.prev_hand_x is not None and dt > 0:
            vx = (hand_x - session.prev_hand_x) / dt
            vy = (hand_y - session.prev_hand_y) / dt
            speed = (vx ** 2 + vy ** 2) ** 0.5

        if hand_x is not None:
            session.prev_hand_x, session.prev_hand_y = hand_x, hand_y

        session.frames_processed += 1
        TOTAL_FRAMES_PROCESSED += 1

        payload: Dict[str, Any] = {
            "detected": hand_x is not None,
            "vx": round(vx, 4),
            "vy": round(vy, 4),
            "speed": round(speed, 4),
            "ls": [round(float(keypoints[5][0]), 4), round(float(keypoints[5][1]), 4)] if keypoints is not None and len(keypoints) > 5 else None,
            "rs": [round(float(keypoints[6][0]), 4), round(float(keypoints[6][1]), 4)] if keypoints is not None and len(keypoints) > 6 else None,
            "lw": [round(float(keypoints[9][0]), 4), round(float(keypoints[9][1]), 4)] if keypoints is not None and len(keypoints) > 9 else None,
            "rw": [round(float(keypoints[10][0]), 4), round(float(keypoints[10][1]), 4)] if keypoints is not None and len(keypoints) > 10 else None,
        }

        # Crucial for hand.js compatibility: Only set x, y when a hand was detected,
        # so frontend does not overwrite target coordinates with null.
        if hand_x is not None and hand_y is not None:
            payload["x"] = round(hand_x, 4)
            payload["y"] = round(hand_y, 4)

        return payload


def decode_image_frame(message: Any) -> Optional[np.ndarray]:
    """Decodes an incoming WebSocket message (raw bytes, base64 data URL, or JSON) into a BGR numpy array."""
    try:
        raw_bytes: Optional[bytes] = None

        if isinstance(message, bytes):
            # Binary frame sent directly over WebSocket
            raw_bytes = message
        elif isinstance(message, str):
            message = message.strip()
            if message.startswith("{"):
                # JSON wrapper: {"image": "...", "type": "frame"}
                try:
                    data = json.loads(message)
                    if not isinstance(data, dict):
                        return None
                    img_field = data.get("image") or data.get("frame") or data.get("data")
                    if isinstance(img_field, str):
                        message = img_field
                    else:
                        return None
                except Exception:
                    return None

            # Base64 string (optional data:image/...;base64, prefix)
            if "," in message:
                message = message.split(",", 1)[1]
            raw_bytes = base64.b64decode(message)

        if not raw_bytes or len(raw_bytes) < 32:
            return None

        np_buf = np.frombuffer(raw_bytes, dtype=np.uint8)
        frame = cv2.imdecode(np_buf, cv2.IMREAD_COLOR)
        if frame is None or frame.size == 0:
            return None

        return frame
    except Exception as e:
        logger.debug(f"Frame decode failure: {e}")
        return None


class CricketTrackingServer:
    """Production WebSocket and HTTP Server for Cricket Vision Tracking."""

    def __init__(self, host: str, port: int, model_path: str):
        self.host = host
        self.port = port
        self.estimator = PoseEstimator(model_path)
        self.executor = ThreadPoolExecutor(max_workers=INFERENCE_WORKERS, thread_name_prefix="inference-worker")
        self.active_sessions: Dict[Any, ClientSession] = {}
        self.server: Optional[Any] = None
        self.is_running = True
        self.local_cam_task: Optional[asyncio.Task] = None

    def get_health_data(self) -> Dict[str, Any]:
        """Returns health and status metadata for health check endpoint."""
        uptime = round(time.time() - SERVER_START_TIME, 1)
        return {
            "status": "healthy" if self.estimator.model is not None else "degraded",
            "service": "cricket-vision-backend",
            "version": "2.0.0",
            "model_loaded": self.estimator.model is not None,
            "active_connections": len(self.active_sessions),
            "uptime_seconds": uptime,
            "total_frames_processed": TOTAL_FRAMES_PROCESSED,
            "inference_workers": INFERENCE_WORKERS,
            "local_webcam_mode": ENABLE_LOCAL_WEBCAM
        }

    def process_http_request(self, connection_or_path: Any, request: Optional[Any] = None) -> Any:
        """
        Intercepts HTTP requests before WebSocket handshake.
        Returns health/status JSON for HTTP requests while allowing WebSocket
        upgrade handshakes to pass through cleanly.
        Supports both websockets >=13 (connection, request) and websockets <13 (path, headers).
        """
        path = ""
        is_websocket_upgrade = False
        is_modern = False

        if request is not None and hasattr(connection_or_path, 'respond'):
            # websockets >= 13.0: (connection, request)
            is_modern = True
            path = getattr(request, 'path', '')
            req_headers = getattr(request, 'headers', {})
            upgrade_hdr = req_headers.get('Upgrade', '') if hasattr(req_headers, 'get') else ''
            if upgrade_hdr.lower() == 'websocket':
                is_websocket_upgrade = True
        elif isinstance(connection_or_path, str):
            # websockets < 13.0: (path, headers)
            is_modern = False
            path = connection_or_path
            headers = request or {}
            upgrade_hdr = headers.get('Upgrade', '') if hasattr(headers, 'get') else ''
            if upgrade_hdr.lower() == 'websocket':
                is_websocket_upgrade = True
        elif hasattr(connection_or_path, 'path'):
            path = connection_or_path.path

        # If client is requesting a WebSocket upgrade, let websockets handle the handshake
        if is_websocket_upgrade:
            return None

        # Handle plain HTTP health checks and index requests
        if path in ('/health', '/ping', '/', '/healthz'):
            health_json = json.dumps(self.get_health_data(), indent=2) + "\n"
            if is_modern:
                response = connection_or_path.respond(
                    http.HTTPStatus.OK,
                    health_json
                )
                if "Content-Type" in response.headers:
                    del response.headers["Content-Type"]
                response.headers["Content-Type"] = "application/json"
                response.headers["Access-Control-Allow-Origin"] = "*"
                response.headers["Access-Control-Allow-Methods"] = "GET, OPTIONS"
                return response
            else:
                body_bytes = health_json.encode('utf-8')
                headers = [
                    ('Content-Type', 'application/json'),
                    ('Content-Length', str(len(body_bytes))),
                    ('Access-Control-Allow-Origin', '*'),
                    ('Access-Control-Allow-Methods', 'GET, OPTIONS'),
                ]
                return (http.HTTPStatus.OK, headers, body_bytes)

        return None

    async def handle_client(self, websocket: Any):
        """Handles incoming WebSocket connection from browser or local client."""
        remote_addr = str(getattr(websocket, 'remote_address', 'unknown'))
        session_id = str(uuid.uuid4())[:8]
        session = ClientSession(session_id, remote_addr)
        self.active_sessions[websocket] = session
        logger.info(f"Client connected [{session_id}] from {remote_addr}. Active connections: {len(self.active_sessions)}")

        loop = asyncio.get_running_loop()

        try:
            async for raw_message in websocket:
                # Handle ping/control
                if isinstance(raw_message, str) and raw_message.strip() == "ping":
                    await websocket.send("pong")
                    continue

                if isinstance(raw_message, str) and raw_message.startswith("{"):
                    try:
                        peek = json.loads(raw_message)
                        if isinstance(peek, dict) and peek.get("type") == "ping":
                            await websocket.send(json.dumps({"type": "pong", "time": time.time()}))
                            continue
                    except Exception:
                        pass

                # Backpressure: If this client's previous frame is still inferring, drop incoming frame
                if session.is_inferring:
                    continue

                # Decode frame
                frame_bgr = decode_image_frame(raw_message)
                if frame_bgr is None:
                    # Invalid frame format or non-image packet: return safe notice
                    try:
                        await websocket.send(json.dumps({"error": "Invalid frame", "detected": False}))
                    except Exception:
                        break
                    continue

                # Run inference off the asyncio event loop using ThreadPoolExecutor
                session.is_inferring = True
                try:
                    result = await loop.run_in_executor(
                        self.executor,
                        self.estimator.process_frame,
                        frame_bgr,
                        session
                    )
                finally:
                    session.is_inferring = False

                # Send tracking result back to client
                await websocket.send(json.dumps(result))

        except websockets.exceptions.ConnectionClosed:
            logger.info(f"Client disconnected normally [{session_id}]")
        except Exception as e:
            logger.warning(f"Error handling client [{session_id}]: {e}")
        finally:
            self.active_sessions.pop(websocket, None)
            logger.info(f"Client removed [{session_id}]. Active connections: {len(self.active_sessions)}")

    async def run_local_webcam_capture(self):
        """
        Optional local webcam capture loop for development mode.
        Captures from cv2.VideoCapture(0) and broadcasts to all connected clients.
        """
        logger.info("Initializing local webcam capture loop (Development Mode)...")
        cap = cv2.VideoCapture(0)
        if not cap.isOpened():
            logger.warning("Local webcam device (index 0) unavailable. Local webcam capture disabled.")
            return

        logger.info("Local webcam capture active. Broadcasting frames to connected clients...")
        loop = asyncio.get_running_loop()

        # Shared dummy session for local cam
        cam_session = ClientSession("local-cam", "127.0.0.1")

        try:
            while self.is_running:
                ret, frame = cap.read()
                if not ret:
                    await asyncio.sleep(0.02)
                    continue

                if len(self.active_sessions) > 0:
                    result = await loop.run_in_executor(
                        self.executor,
                        self.estimator.process_frame,
                        frame,
                        cam_session
                    )

                    # Broadcast to connected clients if hand detected
                    if result.get("detected"):
                        payload_str = json.dumps(result)
                        dead_clients = []
                        for ws in list(self.active_sessions.keys()):
                            try:
                                await asyncio.wait_for(ws.send(payload_str), timeout=0.2)
                            except Exception:
                                dead_clients.append(ws)
                        for dead in dead_clients:
                            self.active_sessions.pop(dead, None)

                await asyncio.sleep(0.01)
        except asyncio.CancelledError:
            pass
        except Exception as e:
            logger.error(f"Error in local webcam capture loop: {e}")
        finally:
            cap.release()
            logger.info("Local webcam released")

    async def start(self):
        """Starts the server and handles life cycle."""
        logger.info(f"Starting Cricket Vision Server on {self.host}:{self.port}...")

        # Configure origin filtering
        origins = None
        if ALLOWED_ORIGINS and ALLOWED_ORIGINS != "*":
            origins = [o.strip() for o in ALLOWED_ORIGINS.split(",") if o.strip()]
            logger.info(f"Restricted WebSocket origins: {origins}")
        else:
            logger.info("Allowing WebSocket connections from any origin (*)")

        try:
            self.server = await websockets.serve(
                self.handle_client,
                self.host,
                self.port,
                process_request=self.process_http_request,
                max_size=MAX_FRAME_SIZE,
                ping_interval=20,
                ping_timeout=20,
                origins=origins
            )
            logger.info(f"Cricket Vision Server running at ws://{self.host}:{self.port} (HTTP healthcheck: http://{self.host}:{self.port}/health)")
        except OSError as e:
            logger.error(f"Failed to bind to {self.host}:{self.port}: {e}")
            sys.exit(1)

        if ENABLE_LOCAL_WEBCAM:
            self.local_cam_task = asyncio.create_task(self.run_local_webcam_capture())

        # Keep server running until shutdown
        stop_event = asyncio.Event()

        def _signal_handler():
            logger.info("Shutdown signal received")
            self.is_running = False
            stop_event.set()

        loop = asyncio.get_running_loop()
        for sig in (signal.SIGINT, signal.SIGTERM):
            try:
                loop.add_signal_handler(sig, _signal_handler)
            except NotImplementedError:
                # Signal handlers not implemented on some OS/environments
                pass

        await stop_event.wait()
        await self.shutdown()

    async def shutdown(self):
        """Gracefully shuts down server and releases resources."""
        logger.info("Commencing graceful server shutdown...")
        self.is_running = False

        if self.local_cam_task:
            self.local_cam_task.cancel()
            try:
                await self.local_cam_task
            except asyncio.CancelledError:
                pass

        if self.server:
            self.server.close()
            await self.server.wait_closed()

        # Close all active client connections
        close_tasks = []
        for ws in list(self.active_sessions.keys()):
            close_tasks.append(ws.close(1001, "Server shutting down"))
        if close_tasks:
            await asyncio.gather(*close_tasks, return_exceptions=True)

        self.executor.shutdown(wait=False)
        logger.info("Cricket Vision Server stopped cleanly")


def main():
    global ENABLE_LOCAL_WEBCAM, PORT, HOST, MODEL_PATH

    parser = argparse.ArgumentParser(description="Cricket Vision Tracking Backend for Railway")
    parser.add_argument("--port", type=int, default=PORT, help=f"Port to bind (default: {PORT})")
    parser.add_argument("--host", type=str, default=HOST, help=f"Host to bind (default: {HOST})")
    parser.add_argument("--model", type=str, default=MODEL_PATH, help=f"Path to YOLOv8 Pose model (default: {MODEL_PATH})")
    parser.add_argument("--local-cam", action="store_true", default=ENABLE_LOCAL_WEBCAM, help="Enable local webcam capture loop")
    args = parser.parse_args()

    PORT = args.port
    HOST = args.host
    MODEL_PATH = args.model
    ENABLE_LOCAL_WEBCAM = args.local_cam

    server = CricketTrackingServer(host=HOST, port=PORT, model_path=MODEL_PATH)
    try:
        asyncio.run(server.start())
    except (KeyboardInterrupt, SystemExit):
        logger.info("Process terminated by user/system")
    except Exception as e:
        logger.critical(f"Fatal error running server: {e}", exc_info=True)
        sys.exit(1)


if __name__ == "__main__":
    main()
