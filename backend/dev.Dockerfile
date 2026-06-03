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
    uv sync

# This should be bind-mounted in dev mode
WORKDIR /opt/pulsetape-docker/backend

ENV IS_DOCKER=1
