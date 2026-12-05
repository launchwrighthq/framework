# The image of one Python app: one image per app. `lw new` does not copy
# the `@runtime/` folder. `lw ci workflows` writes this file to `<app path>/Dockerfile` for each app
# of runtime python, and the project owns the file after that. The build context is the repository
# root, a uv workspace that holds the app as a member. The images and deploy workflows pass the
# stamp and LW_APP_PATH as build args, and the kernel reads the four LW_* stamp variables at boot.
# The default command runs the default process of a Python app: `python -m <app>`,
# each `-` of the app name as `_`, so the app package holds `__main__.py`. The deploy service sets
# the command of each process that the apps section names.
FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.11.30 /uv /uvx /bin/
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PROJECT_ENVIRONMENT=/app/.venv
ARG LW_APP_PATH
RUN test -n "$LW_APP_PATH" || { echo 'build arg LW_APP_PATH is required, for example apps/admin' >&2; exit 1; }
WORKDIR /app
COPY . .
WORKDIR /app/$LW_APP_PATH
RUN uv sync --frozen --no-dev --no-editable
ARG LW_VERSION
ARG LW_RELEASE
ARG LW_COMMIT
ARG LW_BUILT_AT
ENV LW_VERSION=$LW_VERSION LW_RELEASE=$LW_RELEASE LW_COMMIT=$LW_COMMIT LW_BUILT_AT=$LW_BUILT_AT LW_APP_PATH=$LW_APP_PATH PATH=/app/.venv/bin:$PATH PYTHONUNBUFFERED=1
CMD ["python", "-m", "__LW_APP_MODULE__"]
