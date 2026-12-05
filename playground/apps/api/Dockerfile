# The image of the app `api`. `lw ci workflows` writes this file when it is
# missing, and the project owns it after that. The build context is the repository root. The
# deploy and images workflows pass the stamp of the run as build args, and the kernel reads the
# four LW_* variables at boot. The `start` script of apps/api/package.json starts the app.
# `lw build client` writes the client and server bundles of the web app that this app renders.
FROM node:22-slim
WORKDIR /app
COPY . .
RUN npm ci
RUN npx lw build client
ARG LW_VERSION
ARG LW_RELEASE
ARG LW_COMMIT
ARG LW_BUILT_AT
ENV LW_VERSION=$LW_VERSION LW_RELEASE=$LW_RELEASE LW_COMMIT=$LW_COMMIT LW_BUILT_AT=$LW_BUILT_AT NODE_ENV=production
CMD ["npm", "start", "--workspace", "apps/api"]
