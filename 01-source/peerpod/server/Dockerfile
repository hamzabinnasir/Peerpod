# Peerpod API server
FROM node:22-slim
WORKDIR /app
COPY shared ./shared
COPY server/package*.json ./server/
RUN cd server && npm ci --omit=dev
COPY server ./server
WORKDIR /app/server
ENV NODE_ENV=production
EXPOSE 4000
CMD ["node", "src/index.ts"]
