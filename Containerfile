FROM node:26-alpine AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "$(node -p 'require("./package.json").packageManager')" && pnpm install --frozen-lockfile --ignore-scripts
COPY . .
RUN pnpm run build

FROM joseluisq/static-web-server:2
COPY --from=build /app/dist/lunch-buddy/browser /public
COPY sws.toml /config.toml
ENV SERVER_CONFIG_FILE=/config.toml
EXPOSE 3000
