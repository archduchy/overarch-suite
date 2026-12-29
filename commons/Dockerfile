# See docs/hosting.md, "Docker". Not tried yet.
FROM node:24-alpine
WORKDIR /srv
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY name.json version.json ./
COPY host ./host
COPY app/page ./app/page
RUN mkdir /data && chown node:node /data
USER node
ENV COMMONS_DATA=/data COMMONS_LISTEN=0.0.0.0 COMMONS_PORT=4390
VOLUME /data
EXPOSE 4390
STOPSIGNAL SIGTERM
CMD ["node", "host/main.mjs", "--no-open"]
