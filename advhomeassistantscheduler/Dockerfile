ARG BUILD_FROM=ghcr.io/hassio-addons/base:21.0.8

# Stage 1: Build frontend using Node
FROM node:22-alpine AS frontend

WORKDIR /app/frontend

# Install deps and build React app
COPY frontend/package*.json ./
RUN npm install --no-audit --no-fund --progress=false
COPY frontend/ ./
RUN npm run build

# Stage 2: Final image based on HA add-on base
ARG BUILD_FROM=ghcr.io/hassio-addons/base:21.0.8
FROM ${BUILD_FROM}



# Use bash shell
SHELL ["/bin/bash", "-o", "pipefail", "-c"]

# Install Python
RUN apk add --no-cache python3 py3-pip

# Set working directory
WORKDIR /app

# Copy Python backend
COPY backend/requirements.txt .
RUN pip3 install --no-cache-dir -r requirements.txt
COPY backend/ /app/

# Copy built frontend from stage 1
COPY --from=frontend /app/frontend/dist/ /app/frontend/

# Copy and ensure run.sh is executable
COPY run.sh /run.sh
RUN chmod +x /run.sh

# Expose the port Flask will listen on (must match config.yaml ingress_port)
EXPOSE 5000

# Entrypoint
CMD [ "/run.sh" ]
