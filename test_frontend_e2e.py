#!/usr/bin/env python3
"""
E2E Integration Test: Frontend Binary JPEG Transmission <-> Backend Tracking
=============================================================================
Simulates the exact browser pipeline from src/environment/hand.js:
- Encodes a 320x240 frame as a binary JPEG Blob
- Connects to the WebSocket backend
- Transmits binary frame at ~18 FPS
- Validates the JSON tracking coordinate response schema expected by Babylon.js
"""

import os
import sys
import time
import json
import asyncio
import unittest

import numpy as np
import cv2
import websockets

import app
from app import CricketTrackingServer


class TestFrontendE2EIntegration(unittest.IsolatedAsyncioTestCase):
    """Simulates browser client connecting and sending binary JPEG frames."""

    async def asyncSetUp(self):
        from unittest.mock import MagicMock
        self.port = 9888
        self.server = CricketTrackingServer("127.0.0.1", self.port, "yolov8n-pose.pt")

        # Mock YOLO model if not loaded in test environment
        if self.server.estimator.model is None:
            mock_model = MagicMock()
            mock_result = MagicMock()
            mock_keypoints = MagicMock()
            mock_keypoints.__len__.return_value = 1

            kps = np.zeros((17, 2), dtype=np.float32)
            kps[5] = [0.45, 0.35]   # ls
            kps[6] = [0.55, 0.35]   # rs
            kps[9] = [0.48, 0.62]   # rw
            kps[10] = [0.0, 0.0]    # lw

            mock_tensor = MagicMock()
            mock_tensor.cpu().numpy.return_value = kps
            mock_keypoints.xyn = [mock_tensor]
            mock_result.keypoints = mock_keypoints
            mock_model.return_value = [mock_result]
            self.server.estimator.model = mock_model

        self.ws_server = await websockets.serve(
            self.server.handle_client,
            "127.0.0.1",
            self.port,
            process_request=self.server.process_http_request
        )

    async def asyncTearDown(self):
        self.ws_server.close()
        await self.ws_server.wait_closed()

    async def test_binary_jpeg_streaming_pipeline(self):
        """Simulates browser canvas.toBlob() JPEG frame streaming."""
        uri = f"ws://127.0.0.1:{self.port}"

        # Generate a synthetic 320x240 BGR image frame
        synthetic_frame = np.zeros((240, 320, 3), dtype=np.uint8)
        synthetic_frame[50:180, 100:220] = (200, 150, 100) # Simple block
        success, encoded_buf = cv2.imencode(".jpg", synthetic_frame, [int(cv2.IMWRITE_JPEG_QUALITY), 65])
        self.assertTrue(success)
        jpeg_binary_bytes = encoded_buf.tobytes()

        async with websockets.connect(uri) as client:
            self.assertEqual(len(self.server.active_sessions), 1)

            # Send 5 sequential frames (simulating non-overlapping capture loop at 18 FPS)
            for frame_idx in range(5):
                t_send = time.time()
                await client.send(jpeg_binary_bytes)

                raw_resp = await asyncio.wait_for(client.recv(), timeout=2.0)
                resp = json.loads(raw_resp)

                # Validate expected response schema required by hand.js
                self.assertIn("detected", resp)
                self.assertIn("speed", resp)
                self.assertIn("vx", resp)
                self.assertIn("vy", resp)
                self.assertIn("ls", resp)
                self.assertIn("rs", resp)
                self.assertIn("lw", resp)
                self.assertIn("rw", resp)

                # Speed and velocity must be valid numbers
                self.assertIsInstance(resp["speed"], (int, float))
                self.assertIsInstance(resp["vx"], (int, float))
                self.assertIsInstance(resp["vy"], (int, float))

                # If detected, x and y must be normalized floats in [0, 1]
                if resp["detected"]:
                    self.assertIn("x", resp)
                    self.assertIn("y", resp)
                    self.assertGreaterEqual(resp["x"], 0.0)
                    self.assertLessEqual(resp["x"], 1.0)
                    self.assertGreaterEqual(resp["y"], 0.0)
                    self.assertLessEqual(resp["y"], 1.0)
                else:
                    # If not detected, x and y must NOT be present
                    self.assertNotIn("x", resp)
                    self.assertNotIn("y", resp)

                await asyncio.sleep(0.04)  # ~25ms gap between frames

        # Disconnection should be cleaned up cleanly
        await asyncio.sleep(0.1)
        self.assertEqual(len(self.server.active_sessions), 0)


if __name__ == "__main__":
    unittest.main()
