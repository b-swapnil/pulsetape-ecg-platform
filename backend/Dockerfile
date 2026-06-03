FROM python:3.13.8

# Python Settings
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

WORKDIR /opt/pulsetape-docker

# Copy uv binary from official docker image
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

# Configure virtual environment
RUN python -m venv .venv
ENV PATH="/opt/pulsetape-docker/.venv/bin:${PATH}"

# Copy dependency management files, install dependencies
COPY ./pyproject.toml ./uv.* ./
ENV UV_LINK_MODE=copy
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --no-dev

# Copy backend source code
COPY ./backend /opt/pulsetape-docker/backend

WORKDIR /opt/pulsetape-docker/backend

# Copy build_info
RUN mkdir -p /opt/pulsetape-docker/backend/static/build_meta
COPY ./build/out/meta /opt/pulsetape-docker/backend/static/build_meta

# ==== Static Build & Check =====

# NOTE: There are some runtime environment variable checks that we don't want
# to trigger, just while running build checks
ENV RUNTIME_ENV="build"

# Collect static files
RUN uv run python manage.py collectstatic --clear --noinput

# Run Django checks
RUN uv run python manage.py check

# Make sure to set to prod as the final value
ENV RUNTIME_ENV="prod"

# ==================================


ARG GIT_HASH
ARG GIT_REF_NAME
ARG BUILD_STAMP_SEC
ARG BACKEND_VERSION
ARG MOBILE_APP_VERSION

ENV GIT_HASH=${GIT_HASH}
ENV GIT_REF_NAME=${GIT_REF_NAME}
ENV BUILD_STAMP_SEC=${BUILD_STAMP_SEC}
ENV BACKEND_VERSION=${BACKEND_VERSION}
ENV MOBILE_APP_VERSION=${MOBILE_APP_VERSION}
ENV IS_DOCKER=1

LABEL GIT_HASH=$GIT_HASH
LABEL GIT_REF_NAME=$GIT_REF_NAME
