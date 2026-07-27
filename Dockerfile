# 生产 / 云部署
FROM node:22-bookworm-slim

WORKDIR /app

COPY server/package.json server/package-lock.json* ./server/
COPY web/package.json web/package-lock.json* ./web/

RUN cd server && npm install --omit=dev \
  && cd ../web && npm install

COPY server ./server
COPY web ./web

RUN cd web && npm run build

ENV PORT=3001
ENV NODE_ENV=production
ENV DB_PATH=./data/inventory.db

EXPOSE 3001
WORKDIR /app/server
CMD ["npm", "start"]
