FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev && npx playwright install --with-deps chromium && apt-get update && apt-get install -y --no-install-recommends pulseaudio pulseaudio-utils xvfb && rm -rf /var/lib/apt/lists/*
COPY . .
RUN chown -R node:node /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npx playwright install chromium && chmod -R a+rX /ms-playwright
USER node
CMD ["bash","setup-audio.sh","xvfb-run","-a","node","cloud.js"]
