# syntax=docker/dockerfile:1
# The image of an instance. Nothing about an instance is built in: every setting is read when the
# server runs, so one image serves any instance.

FROM oven/bun:1.5 AS builder
WORKDIR /src
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun --bun next build
# The migration runner as one file: the standalone server does not carry its sources.
RUN bun build lib/db/migrate.ts --target=bun --outfile=migrate.js

FROM oven/bun:1.5-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=builder /src/.next/standalone ./
COPY --from=builder /src/.next/static ./.next/static
COPY --from=builder /src/public ./public
COPY --from=builder /src/migrate.js ./
COPY --from=builder /src/drizzle ./drizzle
COPY entrypoint.sh ./
USER bun
EXPOSE 3000
CMD ["sh", "/app/entrypoint.sh"]
