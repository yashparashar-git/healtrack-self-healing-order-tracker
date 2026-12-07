# # Base Node.js image
# FROM node:24-bookworm-slim

# # Set working directory
# WORKDIR /app

# # Set production environment
# ENV NODE_ENV=production

# # Copy dependency configuration
# COPY package.json package-lock.json ./

# # Install production dependencies
# RUN npm ci --omit=dev

# # Copy application source code
# COPY . .

# # Expose backend port
# EXPOSE 5000

# # Start backend using PM2
# CMD ["./node_modules/.bin/pm2-runtime", "ecosystem.config.js"]
# Base Node.js image
FROM node:24-bookworm-slim

# Install Linux process utilities for PM2
RUN apt-get update \
    && apt-get install -y --no-install-recommends procps \
    && rm -rf /var/lib/apt/lists/*

# Set working directory
WORKDIR /app

# Production environment
ENV NODE_ENV=production

# Copy dependency configuration
COPY package.json package-lock.json ./

# Install production dependencies
RUN npm ci --omit=dev

# Copy application source code
COPY . .

# Expose backend port
EXPOSE 5000

# Start backend using PM2
CMD ["./node_modules/.bin/pm2-runtime", "ecosystem.config.js"]