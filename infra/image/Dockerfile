# syntax=docker/dockerfile:1.7
# The all-in-one image (ADR-012): docker build -f infra/image/Dockerfile --build-arg OG_VERSION=<v> -t <tag> .
# Pin each image by digest when bumping it: docker buildx imagetools inspect <name:tag>.
ARG NODE_IMAGE=node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298
ARG PG_IMAGE=postgres:16-trixie@sha256:8c56a5f8982cf54400049fdfa1887ac6c3894f9a3c2e1c96646a69a7b9751084
ARG GO_IMAGE=golang:1.27.5-trixie@sha256:9e90ede802d84ae4c908cea5ebd9751386bd5c925d94e51c45b38844341e4e50
ARG BASE_IMAGE=debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979

FROM ${NODE_IMAGE} AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /src
RUN corepack enable
COPY . .
RUN --mount=type=cache,id=og-pnpm,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
RUN pnpm -r build
# --ignore-scripts: api's postinstall runs `prisma generate`, and prisma is a devDependency now.
RUN --mount=type=cache,id=og-pnpm,target=/root/.local/share/pnpm/store \
    pnpm --filter @openglazier/api deploy --prod --legacy --ignore-scripts /out/app \
 && cd /out/app && /src/apps/api/node_modules/.bin/prisma generate --schema prisma/schema.prisma \
 && sh /src/infra/image/prune.sh /out/app \
 && cp -r /src/apps/web/dist /out/srv

FROM ${PG_IMAGE} AS pg
# Caddy and restic are rebuilt from their released module sources: the upstream binaries were built with
# a Go and x/net (and Caddy's klauspost/compress) that carry HIGH CVEs (GO-2026-6860/6865/7037/7038/7039/
# 7049/7051). The go command checks every module against sum.golang.org. Drop each bump (and go back to the
# official images) once an upstream release is built with it.
FROM ${GO_IMAGE} AS gobin
ARG CADDY_VERSION=v2.11.9
ARG RESTIC_VERSION=v0.20.0
ENV CGO_ENABLED=0 GOFLAGS=-trimpath
WORKDIR /caddy
# Caddy's own cmd/caddy/main.go, built as a dependency (as xcaddy does) so `caddy version` names the release.
# Build tags match the upstream binaries (restic's self-update command is left out: the image is updated as a whole).
COPY <<EOF main.go
package main

import (
	caddycmd "github.com/caddyserver/caddy/v2/cmd"
	_ "github.com/caddyserver/caddy/v2/modules/standard"
)

func main() { caddycmd.Main() }
EOF
RUN --mount=type=cache,id=og-gomod,target=/go/pkg/mod --mount=type=cache,id=og-gobuild,target=/root/.cache/go-build \
    go mod init caddy \
 && go get github.com/caddyserver/caddy/v2@${CADDY_VERSION} golang.org/x/net@v0.64.0 github.com/klauspost/compress@v1.20.2 \
 && go mod tidy && go build -tags nobadger,nomysql,nopgx -ldflags='-s -w' -o /out/caddy . \
 && go mod download github.com/restic/restic@${RESTIC_VERSION} \
 && cp -r /go/pkg/mod/github.com/restic/restic@${RESTIC_VERSION} /restic && chmod -R u+w /restic && cd /restic \
 && go get golang.org/x/net@v0.64.0 \
 && go build -tags disable_grpc_modules -ldflags='-s -w' -o /out/restic ./cmd/restic
FROM ${NODE_IMAGE} AS node

FROM ${BASE_IMAGE}
ARG OG_VERSION=dev
ARG S6_OVERLAY_VERSION=3.2.3.2
ADD --checksum=sha256:5379750ed30a84bbd2e2dd74847ba6b5bd29cd0b2e3ea2ec58049b57eb2eda12 https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION}/s6-overlay-noarch.tar.xz /tmp/
ADD --checksum=sha256:e6befcc96a437a3831386ecfc51808c5d3e939dc5fe3c02ae9284599e8aa2408 https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION}/s6-overlay-x86_64.tar.xz /tmp/
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=pg /usr/lib/postgresql/16 /usr/lib/postgresql/16
COPY --from=pg /usr/share/postgresql/16 /usr/share/postgresql/16
# Debian's postgresql.conf.sample in 16/ is a symlink to this one.
COPY --from=pg /usr/share/postgresql/postgresql.conf.sample /usr/share/postgresql/postgresql.conf.sample
COPY --from=gobin /out/caddy /out/restic /usr/local/bin/
# shortcut: libgbm1 drags in Mesa's GPU stack (~200 MB of LLVM) that headless printing never loads; apt then sees libgbm1 as broken, and the image never runs apt again. Drop when Debian splits it out.
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium-headless-shell fonts-liberation fonts-dejavu-core \
      libicu76 libxml2 liblz4-1 libzstd1 libssl3t64 libgssapi-krb5-2 libldap2 libpam0g libsystemd0 libuuid1 libpq5 libreadline8t64 \
      ca-certificates tzdata util-linux xz-utils libcap2-bin \
 && tar -C / -Jxpf /tmp/s6-overlay-noarch.tar.xz && tar -C / -Jxpf /tmp/s6-overlay-x86_64.tar.xz && rm /tmp/s6-overlay-*.tar.xz \
 && groupadd -g 999 postgres && useradd -r -u 999 -g postgres -d /nonexistent -s /usr/sbin/nologin postgres \
 && groupadd -g 1000 og && useradd -r -u 1000 -g og -d /nonexistent -s /usr/sbin/nologin og \
 && groupadd -g 998 caddy && useradd -r -u 998 -g caddy -d /nonexistent -s /usr/sbin/nologin caddy \
 && setcap cap_net_bind_service=+ep /usr/local/bin/caddy \
 && apt-get purge -y --auto-remove libcap2-bin xz-utils && rm -rf /var/lib/apt/lists/* /var/cache/apt/* \
 && dpkg --purge --force-depends libllvm19 libz3-4 mesa-libgallium libgl1-mesa-dri \
 && rm -rf /usr/lib/postgresql/16/lib/llvmjit* /usr/lib/postgresql/16/lib/bitcode \
 && find /usr/lib/chromium/locales -type f ! -name 'en-US*' -delete
COPY --from=build /out/app /app
COPY --from=build /out/srv /srv
COPY infra/caddy/Caddyfile /etc/caddy/Caddyfile
COPY infra/image/rootfs/ /
ENV PATH=/command:/usr/lib/postgresql/16/bin:$PATH \
    OG_VERSION=${OG_VERSION} \
    NODE_ENV=production \
    NODE_OPTIONS=--max-old-space-size=1536 \
    CPU_POOL_THREADS=2 \
    PDF_PAGES=2 \
    CHROMIUM_NO_SANDBOX=1 \
    S6_BEHAVIOUR_IF_STAGE2_FAILS=2 \
    S6_CMD_WAIT_FOR_SERVICES_MAXTIME=0 \
    S6_SERVICES_GRACETIME=30000 \
    S6_KILL_GRACETIME=5000 \
    XDG_DATA_HOME=/data \
    XDG_CONFIG_HOME=/tmp/caddy-config \
    RESTIC_CACHE_DIR=/tmp/restic-cache
LABEL org.opencontainers.image.source=https://github.com/joeglenn/openglazier \
      org.opencontainers.image.version=${OG_VERSION} \
      org.opencontainers.image.licenses=AGPL-3.0-only
EXPOSE 80 443
HEALTHCHECK --interval=30s --timeout=5s --start-period=180s --retries=3 \
  CMD ["node","-e","fetch('http://127.0.0.1:3000/readyz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["/init"]
