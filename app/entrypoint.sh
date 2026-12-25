#!/bin/sh
# Apply pending database migrations, then start the server. A failed migration stops the
# start, so a broken schema never serves anyone; exec hands the server the stop signals.
set -e
bun /app/migrate.js
exec bun /app/server.js
