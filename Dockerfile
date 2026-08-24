# Build the web UI
FROM node:22-alpine AS client-build
WORKDIR /app
COPY client/package.json client/package-lock.json client/
RUN npm ci --prefix client --no-audit --no-fund
COPY client client
RUN npm run build --prefix client

# Runtime: API server + built UI, database on the /data volume
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY server/package.json server/package-lock.json server/
RUN npm ci --omit=dev --prefix server --no-audit --no-fund
COPY server server
COPY --from=client-build /app/client/dist client/dist

ENV PORT=4000 \
    DB_PATH=/data/aragocor.db
RUN mkdir -p /data
VOLUME /data
EXPOSE 4000

CMD ["node", "--disable-warning=ExperimentalWarning", "server/src/index.js"]
