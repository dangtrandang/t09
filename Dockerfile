FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY config ./config
COPY web ./web
RUN npm run build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3010 DB_PATH=/app/data/realchill.db
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/web/public/assets/audio ./dist/public/assets/audio
COPY --from=build /app/src/db/migrations ./src/db/migrations
COPY config ./config
RUN mkdir -p /app/data
EXPOSE 3010
CMD ["node", "--experimental-sqlite", "dist/index.js"]
