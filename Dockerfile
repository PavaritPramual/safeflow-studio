FROM node:24-bookworm-slim

WORKDIR /app
RUN npm install --global pnpm@11.25.0

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/backend/package.json ./apps/backend/
COPY packages/core/package.json ./packages/core/
RUN pnpm install --prod --frozen-lockfile

COPY apps/backend/src ./apps/backend/src
COPY packages/contracts/home.ts ./packages/contracts/home.ts
COPY packages/core/src ./packages/core/src

USER node
EXPOSE 3000
CMD ["node", "apps/backend/src/server.ts"]
