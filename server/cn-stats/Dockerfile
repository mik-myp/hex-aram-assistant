FROM node:24.23.0-bookworm-slim AS build
WORKDIR /app
COPY package.json ./
COPY scripts ./scripts
COPY src ./src
RUN node scripts/build.mjs

FROM node:24.23.0-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 DB_PATH=/var/lib/cn-stats/matches.db OUT_DIR=/app/public/stats
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY data/item-catalog.json ./data/item-catalog.json
COPY package.json ./
RUN mkdir -p /app/public/stats /var/lib/cn-stats && chown -R node:node /app /var/lib/cn-stats \
  && groupadd --gid 10001 hexbuddy-secret
USER node
EXPOSE 8787
CMD ["node", "--max-old-space-size=64", "--max-semi-space-size=1", "dist/server.js"]
