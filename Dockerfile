# Production image for Google Cloud Run / Render / Railway / Fly.io
FROM node:22-slim

WORKDIR /app

# Install dependencies cleanly using package-lock.json when present
COPY package.json package-lock.json* ./
RUN npm ci || npm install

# Copy application source and build Vite production bundle
COPY . .
RUN npm run build && mkdir -p /app/.cache && chmod -R 777 /app/.cache

ENV NODE_ENV=production
ENV PORT=7860
ENV NODE_OPTIONS="--max-old-space-size=4096"
EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 7860) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "run", "start"]
