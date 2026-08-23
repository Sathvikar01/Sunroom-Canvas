FROM node:20 AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

FROM node:20
WORKDIR /app

RUN groupadd -r appuser && useradd -r -g appuser -d /app -s /sbin/nologin appuser

ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN mkdir -p /var/data/node-1 /var/data/node-2 /var/data/node-3 && \
    chown -R appuser:appuser /app /var/data && \
    chmod +x /app/entrypoint.sh

EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/app/entrypoint.sh"]
