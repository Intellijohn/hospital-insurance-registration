FROM node:22-alpine AS base
RUN apk add --no-cache openssl
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY prisma ./prisma
RUN npx prisma generate

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY prisma ./prisma
COPY --from=base /app/node_modules/.prisma ./node_modules/.prisma

COPY --from=base /app/dist ./dist

EXPOSE 4000
# The shared Azure database is changed only through reviewed server/sql/*.sql files, never on start-up.
CMD ["node", "dist/index.js"]
