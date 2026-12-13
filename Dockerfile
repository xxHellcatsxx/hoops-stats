# Hoops stats: one small container, no npm packages.
FROM node:24-alpine

ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data

WORKDIR /app
COPY app/ ./

# Run as the TrueNAS "apps" user (568) by default; override with `user:` in compose.
RUN mkdir -p /data && chown 568:568 /data
USER 568:568

EXPOSE 8080
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1

CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
