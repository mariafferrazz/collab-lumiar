FROM node:24-bookworm-slim
WORKDIR /app
RUN chown node:node /app
COPY --chown=node:node package.json package-lock.json ./
USER node
RUN npm ci --include=dev
COPY --chown=node:node next.config.ts tsconfig.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build
ENV NODE_ENV=production
CMD ["npm", "start"]
