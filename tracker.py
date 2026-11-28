#!/usr/bin/env python3
"""
Cricket Vision Tracking Server - Local Development Entry Point
==============================================================
Backward-compatible wrapper for app.py. When run directly, this activates
local webcam capture mode by default for local development, while also supporting
all production Railway features (dynamic PORT, HTTP /health, off-thread inference).
"""

import os
import sys

# Default to enabling local webcam when run directly via tracker.py,
# unless explicitly disabled by the user via environment variable.
if "ENABLE_LOCAL_WEBCAM" not in os.environ:
    os.environ["ENABLE_LOCAL_WEBCAM"] = "true"

from app import main

if __name__ == "__main__":
    main()
