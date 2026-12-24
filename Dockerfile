FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS packages
WORKDIR /app
COPY package.json package-lock.json ./
# No install scripts, ever: that is the door most of this year's poisoned packages came in through.
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
# The base image is pinned, so whatever its distribution fixed since then comes in here.
RUN apk upgrade --no-cache
# Nothing in here installs anything, so nothing that could stays. /keys belongs to whoever runs it: a new volume takes that.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /opt/yarn* /usr/local/bin/yarn* && mkdir /keys && chown node:node /keys && chmod 700 /keys
WORKDIR /app
COPY --from=packages /app/node_modules node_modules
COPY package.json LICENSE ./
COPY src src
ENV NODE_ENV=production NODE_OPTIONS=--disable-warning=ExperimentalWarning KEYHOLE_HOST=0.0.0.0
USER 1000:1000
EXPOSE 8080 8081 8082
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s CMD ["wget", "-qO-", "http://127.0.0.1:8082/readyz"]
ENTRYPOINT ["node", "src/cli/keyhole.ts"]
CMD ["serve"]
