FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/scripts/start-app.mjs ./scripts/start-app.mjs
COPY --from=build /app/scripts/healthcheck.mjs ./scripts/healthcheck.mjs
COPY --from=build /app/package.json ./package.json
USER node
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=6 CMD ["node","scripts/healthcheck.mjs"]
CMD ["node","scripts/start-app.mjs"]
