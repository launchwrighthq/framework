# The image of one Node app: one image per app. `lw ci workflows` writes
# this file to `<app path>/Dockerfile` for each app of runtime node, and the project owns the file
# after that. The build context is the repository root. The images and deploy workflows pass the
# stamp and LW_APP_PATH, the folder of the app, as build args. The kernel reads the four LW_* stamp
# variables at boot. The `start` script of the app's package.json starts the default process. The
# deploy service sets the command of each other process.
FROM node:22-slim
ARG LW_APP_PATH
RUN test -n "$LW_APP_PATH" || { echo 'build arg LW_APP_PATH is required, for example apps/api' >&2; exit 1; }
WORKDIR /app
COPY . .
RUN npm ci
ARG LW_VERSION
ARG LW_RELEASE
ARG LW_COMMIT
ARG LW_BUILT_AT
ENV LW_VERSION=$LW_VERSION LW_RELEASE=$LW_RELEASE LW_COMMIT=$LW_COMMIT LW_BUILT_AT=$LW_BUILT_AT LW_APP_PATH=$LW_APP_PATH NODE_ENV=production
CMD ["sh", "-c", "exec npm start --workspace \"$LW_APP_PATH\""]
