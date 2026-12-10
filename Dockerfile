# Background worker image (the web app deploys to Vercel; see docs/DEPLOYMENT.md).
# Runs the TypeScript entrypoint through tsx, the same way as in development, so there is
# no separate build step to drift from what the tests exercise.
FROM node:22-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
# Dev dependencies stay: the Prisma CLI runs `migrate deploy` from this image at release time.
# `prisma generate` needs the schema, not a database.
RUN npm ci --ignore-scripts && npx prisma generate

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/src/generated ./src/generated
COPY package.json tsconfig.json prisma.config.ts ./
COPY prisma ./prisma
COPY src ./src
USER node
# PORT enables the /healthz endpoint for the host's health checks.
ENV PORT=8080
EXPOSE 8080
CMD ["node", "--import", "tsx", "src/worker/index.ts"]
