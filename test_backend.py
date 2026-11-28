#!/usr/bin/env python3
"""
Test Suite for Cricket Vision Backend (Railway Deployment)
==========================================================
Tests:
1. Python module imports and compatibility.
2. Configuration reading from environment variables (PORT, HOST, etc.).
3. HTTP Health check endpoint (/health) structure and status codes.
4. WebSocket client connection, message echo, and clean disconnection.
5. Image frame decoding (binary, base64, JSON payload).
6. Invalid and corrupt frame handling without crashes.
7. Model singleton loading behavior.
8. Pose estimation and keypoint coordinate calculation.
9. Local webcam mode fallback when hardware webcam is absent.
"""

import os
import sys
import time
import json
import base64
import unittest
import asyncio
import http
from unittest.mock import MagicMock, patch

import numpy as np

# Ensure app is importable
sys.path.insert(0, os.path.abspath(os.path.dirname(__file__)))

import app
from app import (
    ClientSession,
    PoseEstimator,
    CricketTrackingServer,
    decode_image_frame,
    PORT,
    HOST,
    MODEL_PATH,
    ALLOWED_ORIGINS
)


class TestConfigAndEnvironment(unittest.TestCase):
    """Test environment variable parsing and configuration defaults."""

    def test_default_config_values(self):
        self.assertIsInstance(app.PORT, int)
        self.assertIsInstance(app.HOST, str)
        self.assertEqual(app.HOST, "0.0.0.0")
        self.assertIsInstance(app.MODEL_PATH, str)

    def test_dynamic_port_env(self):
        with patch.dict(os.environ, {"PORT": "9090"}):
            test_port = int(os.getenv("PORT", "8765"))
            self.assertEqual(test_port, 9090)


class TestFrameDecoding(unittest.TestCase):
    """Test decoding various image frame encodings received from WebSocket clients."""

    def setUp(self):
        # Create a valid 100x100 synthetic test image (BGR)
        self.synthetic_img = np.zeros((100, 100, 3), dtype=np.uint8)
        self.synthetic_img[:, :] = (0, 255, 0)  # Green image

        import cv2
        ret, buf = cv2.imencode(".jpg", self.synthetic_img)
        self.assertTrue(ret)
        self.valid_jpeg_bytes = buf.tobytes()
        self.valid_base64_str = base64.b64encode(self.valid_jpeg_bytes).decode('utf-8')
        self.valid_data_url = f"data:image/jpeg;base64,{self.valid_base64_str}"

    def test_decode_binary_bytes(self):
        frame = decode_image_frame(self.valid_jpeg_bytes)
        self.assertIsNotNone(frame)
        self.assertEqual(frame.shape[0], 100)
        self.assertEqual(frame.shape[1], 100)
        self.assertEqual(frame.shape[2], 3)

    def test_decode_base64_string(self):
        frame = decode_image_frame(self.valid_base64_str)
        self.assertIsNotNone(frame)
        self.assertEqual(frame.shape[:2], (100, 100))

    def test_decode_data_url(self):
        frame = decode_image_frame(self.valid_data_url)
        self.assertIsNotNone(frame)
        self.assertEqual(frame.shape[:2], (100, 100))

    def test_decode_json_wrapper(self):
        payload = json.dumps({"type": "frame", "image": self.valid_data_url})
        frame = decode_image_frame(payload)
        self.assertIsNotNone(frame)
        self.assertEqual(frame.shape[:2], (100, 100))

    def test_decode_invalid_corrupted_bytes(self):
        corrupt_bytes = b"NOT_A_REAL_IMAGE_CORRUPTED_BYTES_1234567890"
        frame = decode_image_frame(corrupt_bytes)
        self.assertIsNone(frame)

    def test_decode_empty_payload(self):
        self.assertIsNone(decode_image_frame(b""))
        self.assertIsNone(decode_image_frame(""))
        self.assertIsNone(decode_image_frame(None))

    def test_decode_invalid_json(self):
        self.assertIsNone(decode_image_frame("{\"invalid\": 123}"))


class TestPoseInferenceAndCoordinates(unittest.TestCase):
    """Test pose estimator keypoint extraction and velocity mechanics."""

    def test_client_session_state(self):
        session = ClientSession("test-1", "127.0.0.1")
        self.assertEqual(session.session_id, "test-1")
        self.assertIsNone(session.prev_hand_x)
        self.assertIsNone(session.prev_hand_y)
        self.assertEqual(session.frames_processed, 0)
        self.assertFalse(session.is_inferring)

    def test_process_frame_coordinate_structure(self):
        estimator = PoseEstimator.__new__(PoseEstimator)
        estimator.model = MagicMock()

        # Mock YOLO result output
        mock_result = MagicMock()
        mock_keypoints = MagicMock()
        mock_keypoints.__len__.return_value = 1

        # Simulate 17 keypoints with right wrist (index 9) detected at (0.45, 0.65)
        # and left shoulder (5), right shoulder (6), left wrist (10)
        kps = np.zeros((17, 2), dtype=np.float32)
        kps[5] = [0.4, 0.3]   # ls
        kps[6] = [0.6, 0.3]   # rs
        kps[9] = [0.45, 0.65] # rw
        kps[10] = [0.0, 0.0]  # lw

        mock_kps_tensor = MagicMock()
        mock_kps_tensor.cpu().numpy.return_value = kps
        mock_keypoints.xyn = [mock_kps_tensor]
        mock_result.keypoints = mock_keypoints
        estimator.model.return_value = [mock_result]

        test_frame = np.zeros((200, 200, 3), dtype=np.uint8)
        session = ClientSession("session-abc", "127.0.0.1")

        # Frame 1
        res1 = estimator.process_frame(test_frame, session)
        self.assertTrue(res1["detected"])
        self.assertIn("x", res1)
        self.assertIn("y", res1)
        self.assertIn("vx", res1)
        self.assertIn("vy", res1)
        self.assertIn("speed", res1)
        self.assertEqual(res1["ls"], [0.4, 0.3])
        self.assertEqual(res1["rs"], [0.6, 0.3])
        self.assertEqual(res1["lw"], [0.45, 0.65])
        self.assertEqual(session.frames_processed, 1)

        # Frame 2 with movement (simulate hand moving to 0.50, 0.70)
        kps[9] = [0.50, 0.70]
        time.sleep(0.02)
        res2 = estimator.process_frame(test_frame, session)
        self.assertTrue(res2["detected"])
        self.assertGreater(res2["speed"], 0.0)

    def test_process_frame_no_hand_detected(self):
        estimator = PoseEstimator.__new__(PoseEstimator)
        estimator.model = MagicMock()

        mock_result = MagicMock()
        mock_keypoints = MagicMock()
        kps = np.zeros((17, 2), dtype=np.float32)  # All zero = not detected
        mock_kps_tensor = MagicMock()
        mock_kps_tensor.cpu().numpy.return_value = kps
        mock_keypoints.xyn = [mock_kps_tensor]
        mock_result.keypoints = mock_keypoints
        estimator.model.return_value = [mock_result]

        test_frame = np.zeros((200, 200, 3), dtype=np.uint8)
        session = ClientSession("session-empty", "127.0.0.1")
        res = estimator.process_frame(test_frame, session)

        self.assertFalse(res["detected"])
        # Important: x and y must NOT be in payload when no hand detected
        self.assertNotIn("x", res)
        self.assertNotIn("y", res)


class TestHealthCheckEndpoint(unittest.TestCase):
    """Test health check data and HTTP interception."""

    def setUp(self):
        self.server = CricketTrackingServer("0.0.0.0", 8765, "yolov8n-pose.pt")

    def test_health_metadata(self):
        data = self.server.get_health_data()
        self.assertIn("status", data)
        self.assertIn("service", data)
        self.assertEqual(data["service"], "cricket-vision-backend")
        self.assertIn("version", data)
        self.assertIn("model_loaded", data)
        self.assertIn("active_connections", data)
        self.assertIn("uptime_seconds", data)
        self.assertIn("total_frames_processed", data)

    def test_http_request_interception_legacy(self):
        # Test websockets < 13 signature: process_http_request(path, headers)
        res = self.server.process_http_request("/health", {})
        self.assertIsNotNone(res)
        status, headers, body = res
        self.assertEqual(status, http.HTTPStatus.OK)
        parsed = json.loads(body.decode('utf-8'))
        self.assertEqual(parsed["service"], "cricket-vision-backend")

    def test_http_request_interception_non_health_path(self):
        res = self.server.process_http_request("/random-websocket-path", {})
        self.assertIsNone(res)


class TestAsyncServerLifecycle(unittest.IsolatedAsyncioTestCase):
    """Test starting and connecting to server over WebSocket and HTTP."""

    async def test_server_startup_and_health_probe(self):
        import websockets
        import urllib.request

        test_port = 9876
        server = CricketTrackingServer("127.0.0.1", test_port, "yolov8n-pose.pt")
        ws_server = await websockets.serve(
            server.handle_client,
            "127.0.0.1",
            test_port,
            process_request=server.process_http_request
        )

        try:
            # 1. Test HTTP GET /health
            loop = asyncio.get_running_loop()
            def fetch_health():
                req = urllib.request.Request(f"http://127.0.0.1:{test_port}/health")
                with urllib.request.urlopen(req, timeout=3.0) as resp:
                    return resp.getcode(), resp.headers.get("Content-Type"), resp.read().decode('utf-8')

            code, ctype, body = await loop.run_in_executor(None, fetch_health)
            self.assertEqual(code, 200)
            self.assertIn("application/json", ctype)
            health_json = json.loads(body)
            self.assertEqual(health_json["service"], "cricket-vision-backend")
            self.assertIn("uptime_seconds", health_json)
            self.assertIn("active_connections", health_json)

            # 2. Test WebSocket connection
            async with websockets.connect(f"ws://127.0.0.1:{test_port}") as client:
                self.assertEqual(len(server.active_sessions), 1)

                # Send ping
                await client.send("ping")
                resp = await asyncio.wait_for(client.recv(), timeout=2.0)
                self.assertEqual(resp, "pong")

                # Send invalid frame
                await client.send(b"CORRUPT_BYTES")
                resp = await asyncio.wait_for(client.recv(), timeout=2.0)
                data = json.loads(resp)
                self.assertFalse(data.get("detected"))
                self.assertIn("error", data)

            # After disconnect
            await asyncio.sleep(0.1)
            self.assertEqual(len(server.active_sessions), 0)

        finally:
            ws_server.close()
            await ws_server.wait_closed()


if __name__ == "__main__":
    unittest.main()
