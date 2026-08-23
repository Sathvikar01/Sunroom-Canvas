#!/bin/sh

# Ensure data directory is writable by appuser
if [ -d "$DATA_DIR" ]; then
  chown -R appuser:appuser "$DATA_DIR" 2>/dev/null || true
fi

exec node server.js
