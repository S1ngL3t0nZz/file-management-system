# =====================================================================
# Simple File Management System — Notes App
# Multi-stage Dockerfile: builds Vue 3 frontend + Spring Boot backend,
# serves both from a single Java process (ideal for Railway).
# =====================================================================

# ---------------------------------------------------------------
# Stage 1: Build the Vue 3 frontend (Vite)
# ---------------------------------------------------------------
FROM node:20-slim AS frontend-builder
WORKDIR /app/frontend

# Install all dependencies (fresh resolve avoids platform-specific binary mismatches)
COPY frontend/package.json frontend/package-lock.json ./
RUN npm install

# Copy source and build
COPY frontend/ ./
RUN npm run build

# ---------------------------------------------------------------
# Stage 2: Build the Spring Boot backend (Maven + JDK 21)
# ---------------------------------------------------------------
FROM maven:3.9-eclipse-temurin-21 AS backend-builder
WORKDIR /app/backend

# Cache dependency resolution
COPY backend/pom.xml ./
RUN mvn -q -e dependency:go-offline -DskipTests

# Copy source and compile
COPY backend/src ./src
# Copy built frontend static assets into Spring Boot static resources
COPY --from=frontend-builder /app/frontend/dist ./src/main/resources/static
RUN mvn -q -e package -DskipTests

# ---------------------------------------------------------------
# Stage 3: Runtime — slim JRE 21
# ---------------------------------------------------------------
FROM eclipse-temurin:21-jre-alpine
WORKDIR /app

# Install wget for healthcheck
RUN apk add --no-cache wget

# Create non-root user and writable data directory for H2 fallback
RUN addgroup -S app && adduser -S app -G app \
    && mkdir -p /app/data /app/backend/target \
    && chown -R app:app /app

COPY --from=backend-builder --chown=app:app /app/backend/target/notes-backend-1.0.0.jar /app/backend/target/notes-backend-1.0.0.jar
USER app

# Expose the port Railway injects via $PORT (default 8080)
EXPOSE 8080

# Run the fat jar — Spring Boot picks up $PORT from application.properties (server.port=${PORT:8080})
ENTRYPOINT ["java", "-jar", "/app/backend/target/notes-backend-1.0.0.jar"]

# Healthcheck for Railway / container orchestrators
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD sh -c 'wget -qO- "http://localhost:${PORT:-8080}/api/health" || exit 1'
