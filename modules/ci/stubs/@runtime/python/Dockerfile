# syntax=docker/dockerfile:1
# The image of one Python app: one image per app. `lw new` does not copy
# the `@runtime/` folder. `lw ci workflows` writes this file to `<app path>/Dockerfile` for each app
# of runtime python, and the project owns the file after that. The build context is the repository
# root, a uv workspace that holds the app as a member. The images and deploy workflows pass the
# stamp and LW_APP_PATH as build args, and the kernel reads the four LW_* stamp variables at boot.
# The default command runs the default process of a Python app: `python -m <app>`,
# each `-` of the app name as `_`, so the app package holds `__main__.py`. The deploy service sets
# the command of each process that the apps section names. The install runs before the copy of the
# source, so a code change keeps the dependency layer.
FROM python:3.12-slim AS base
COPY --from=ghcr.io/astral-sh/uv:0.11.30 /uv /uvx /bin/
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /app

# The locked third-party packages of the app, so an edit of a tool section in a pyproject.toml keeps
# the dependency layer. pylock.toml holds the URL of each file, so a package of a second index needs
# no index setting. A dependency on a local folder outside vendor/ needs a COPY of that folder here,
# and a COPY --from=manifests of it before the install.
FROM base AS manifests
ARG LW_APP_PATH
RUN test -n "$LW_APP_PATH" || { echo 'build arg LW_APP_PATH is required, for example apps/admin' >&2; exit 1; }
COPY --parents pyproject.toml uv.lock **/pyproject.toml vendo[r] ./
RUN cd "$LW_APP_PATH" && uv export --quiet --frozen --no-dev --no-emit-workspace --no-header --no-annotate --format pylock.toml --output-file /app/pylock.toml

FROM base
COPY vendo[r] ./vendor
COPY .python-versio[n] ./
COPY --from=manifests /app/pylock.toml ./
RUN uv venv && uv pip install --preview-features pylock --no-deps --requirements pylock.toml && rm pylock.toml
# vendor/ is in place, and a second copy would add its files to this layer again.
COPY --exclude=vendor . .
ARG LW_APP_PATH
WORKDIR /app/$LW_APP_PATH
# Installs the project packages. The third-party packages are in place. uv compares the change time
# of a vendored file, which is new on each builder that pulls the layer, so the names of the installed
# vendored packages go to --no-install-package. --inexact keeps those packages.
RUN uv sync --frozen --no-dev --no-editable --inexact $(uv pip freeze | sed -n 's/^\(.*\) @ file:.*/--no-install-package=\1/p')
ARG LW_VERSION
ARG LW_RELEASE
ARG LW_COMMIT
ARG LW_BUILT_AT
ENV LW_VERSION=$LW_VERSION LW_RELEASE=$LW_RELEASE LW_COMMIT=$LW_COMMIT LW_BUILT_AT=$LW_BUILT_AT LW_APP_PATH=$LW_APP_PATH PATH=/app/.venv/bin:$PATH PYTHONUNBUFFERED=1
CMD ["python", "-m", "__LW_APP_MODULE__"]
