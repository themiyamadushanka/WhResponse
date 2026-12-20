FROM node:22-bookworm-slim
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY package.json ./
RUN npm install --omit=dev && npx playwright install --with-deps --no-shell chromium && apt-get update && apt-get install -y --no-install-recommends pulseaudio pulseaudio-utils xvfb xauth && rm -rf /var/lib/apt/lists/* && chmod -R a+rX /ms-playwright
COPY . .
RUN chown -R node:node /app
USER node
CMD ["bash","setup-audio.sh","xvfb-run","-a","node","cloud.js"]
