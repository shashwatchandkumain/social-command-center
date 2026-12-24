# One image for the API, the website and the worker.
#   API and website:  node apps/server/dist/index.js   (default)
#   Separate worker:  node apps/server/dist/worker.js  (with WORKER_MODE=separate on both)
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production SERVE_WEB=true PORT=4000
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/apps/server/package.json ./apps/server/package.json
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/supabase ./supabase
USER node
EXPOSE 4000
CMD ["node", "--enable-source-maps", "apps/server/dist/index.js"]
