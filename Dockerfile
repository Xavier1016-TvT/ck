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
# 云托管须把 CFS/持久盘挂到 /mnt/data，否则下次发布仍会丢库
ENV DB_PATH=/mnt/data/inventory.db
ENV TZ=Asia/Shanghai
ENV BACKUP_DIR=/mnt/data/backups
ENV BACKUP_KEEP_DAYS=14
ENV BACKUP_HOUR=2
ENV BACKUP_TZ=Asia/Shanghai

EXPOSE 3001
WORKDIR /app/server
CMD ["npm", "start"]
