FROM node:26-bookworm

RUN npm install --global @opencode/cli

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv \
    && python3 -m venv /opt/mkdocs \
    && /opt/mkdocs/bin/pip install --no-cache-dir mkdocs-material \
    && rm -rf /var/lib/apt/lists/*

ENV PATH="/opt/mkdocs/bin:${PATH}"
