FROM node:24.22.1-alpine AS node

FROM oven/bun:1.4.4-alpine AS base
WORKDIR /app

# Build UI
FROM base AS ui

COPY ui/package.json ui/bun.lock ./
RUN bun install --frozen-lockfile
COPY ./ui .
RUN bun run build

FROM base AS release

# Install dependencies
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN apk add --no-cache python3 py3-pip ffmpeg nginx libatomic libstdc++ && node --version
RUN set -x && \
  wget https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -O /usr/bin/yt-dlp && \
  chmod a+x /usr/bin/yt-dlp

# Install packages
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# Copy code
COPY index.ts ./
COPY ./src ./src

# Copy UI
COPY --from=ui /static ./static

# Copy NGINX configuration
COPY nginx.conf /etc/nginx/nginx.conf

EXPOSE 3000/tcp
CMD ["sh", "-c", "nginx && bun run start"]
