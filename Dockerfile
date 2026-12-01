# Production image, e.g. for Google Cloud Run.
# No build step: Node 24 runs the TypeScript sources directly.
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev

COPY src ./src

# Cloud Run injects PORT; MONGODB_URI and DB_NAME come from env vars / Secret Manager.
USER node
CMD ["node", "src/server.ts"]
