# Python base image
FROM python:3.10-slim-bookworm

# Python runtime configuration
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

# Application working directory
WORKDIR /app

# Copy dependency configuration
COPY requirements.txt .

# Install Python dependencies
RUN pip install --no-cache-dir -r requirements.txt

# Copy diagnosis application
COPY app/ ./app/

# Expose FastAPI port
EXPOSE 8000

# Start diagnosis service
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]