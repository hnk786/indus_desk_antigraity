# Production image for Google Cloud Run / Render / Railway / Fly.io
FROM node:22-slim

WORKDIR /app

# Install dependencies cleanly using package-lock.json when present
COPY package.json package-lock.json* ./
RUN npm ci || npm install

# Copy application source and build Vite production bundle
COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=8080
ENV NODE_OPTIONS="--max-old-space-size=360"
EXPOSE 8080

CMD ["npm", "run", "start"]
