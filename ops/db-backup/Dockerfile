# Daily database backup job (Railway cron service). See README.md.
FROM postgres:18
RUN apt-get update && apt-get install -y --no-install-recommends rclone ca-certificates && rm -rf /var/lib/apt/lists/*
COPY backup.sh /usr/local/bin/backup.sh
RUN chmod +x /usr/local/bin/backup.sh
# The restore test starts a private PostgreSQL inside this container, which refuses to run as root.
USER postgres
ENTRYPOINT ["/usr/local/bin/backup.sh"]
