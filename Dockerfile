FROM node:22-bookworm-slim AS ui
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-fund --no-audit
COPY tsconfig.json build.mjs ./
COPY web web
RUN npm run build

FROM rust:1.91-slim-bookworm AS server
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY src src
COPY --from=ui /app/dist dist
RUN cargo build --locked --release && cp target/release/surko /surko

FROM debian:bookworm-slim
LABEL org.opencontainers.image.source="https://github.com/diegoshock/surko"
LABEL org.opencontainers.image.title="Surko"
COPY --from=server /surko /usr/local/bin/surko
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /music /data && chown 99:100 /data
# Unraid mounts the root filesystem read-only. Temporary audio files are
# unlinked immediately after creation in the writable data volume.
ENV TMPDIR=/data
USER 99:100
EXPOSE 4690
ENTRYPOINT ["/usr/local/bin/surko"]
