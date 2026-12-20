#!/bin/bash
set -eu
mkdir -p /app/profile
chown -R node:node /app/profile
chmod 700 /app/profile
echo '[STORAGE] Profile ownership ready'
exec runuser -u node -- bash /app/startup.sh
