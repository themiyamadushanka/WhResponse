FROM node:22-bookworm-slim
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npx playwright install --with-deps --no-shell chromium && apt-get update && apt-get install -y --no-install-recommends pulseaudio pulseaudio-utils xvfb xauth && rm -rf /var/lib/apt/lists/* && chmod -R a+rX /ms-playwright
COPY . .
RUN mkdir -p /tmp/.X11-unix && chown root:root /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix && mkdir -p /data && chown -R node:node /app /data
USER node
CMD ["node","scripts/launch.js","hosted"]
