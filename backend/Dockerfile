# Stage 1: Dependencies
FROM node:26-alpine AS dependencies
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# Stage 2: Production
FROM node:26-alpine AS production
WORKDIR /app
# Pick up security fixes released since the base image was built
RUN apk upgrade --no-cache
COPY --from=dependencies /app/node_modules ./node_modules
COPY server.js auth.js structure.js store.js hierarchy.js examples.js users.js structure.json example-sites.json team.json ./
COPY package.json ./
# The app runs with node directly, so drop the package managers and their dependencies
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
  /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
# Only the rollback drill sets this. It replaces the app with one that always fails its health check.
ARG FAIL_HEALTH_CHECK=false
RUN if [ "$FAIL_HEALTH_CHECK" = "true" ]; then \
  echo "require('http').createServer((req, res) => res.writeHead(503).end()).listen(3000);" > server.js; fi
USER node
EXPOSE 3000 8080
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=5 \
  CMD node -e "require('http').get('http://localhost:3000/health', (r) => { process.exit(r.statusCode === 200 ? 0 : 1); }).on('error', () => { process.exit(1); })"
CMD ["node", "server.js"]