FROM node:22-alpine

WORKDIR /app

# Step 1: Copy ONLY the dependency manifests.
# These change infrequently — usually only when you run pnpm add.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# Step 2: Install dependencies.
# This layer will be cached and reused as long as package.json + pnpm-lock.yaml didn't change.
RUN corepack enable && pnpm install --frozen-lockfile

# Step 3: NOW copy the rest of the code.
# When you edit src/index.ts, only THIS layer (and anything after) is invalidated.
# The expensive pnpm install layer above stays cached.
COPY . .

CMD ["pnpm", "dev"]