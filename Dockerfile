# Dockerfile for Railway Deployment of Cricket Vision Backend
FROM python:3.11-slim

# Prevent Python from writing .pyc files and enable unbuffered logging
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8765 \
    HOST=0.0.0.0 \
    MODEL_PATH=yolov8n-pose.pt \
    ENABLE_LOCAL_WEBCAM=false \
    LOG_LEVEL=INFO

WORKDIR /app

# Install minimal OS dependencies required by OpenCV and curl for health checks
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Install PyTorch CPU-only build first to avoid downloading 2.5GB+ CUDA binaries on Railway
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir torch torchvision --index-url https://download.pytorch.org/whl/cpu

# Copy requirements and install remaining Python dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy model and backend source code
COPY yolov8n-pose.pt .
COPY app.py .
COPY tracker.py .

# Health check using curl to ensure service is responding
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -f http://localhost:${PORT}/health || exit 1

# Expose Railway dynamic port
EXPOSE ${PORT}

# Run production application
CMD ["python", "app.py"]
