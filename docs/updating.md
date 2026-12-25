# Update, back up, restore

## Update

Make a backup, then:

```bash
git pull
make up
```

The new version applies its database changes when it starts. A new setting comes with
a default, so `.env` rarely needs a change; one that has none stops the server at start with a
message that names it, and the new `.env.example` shows what to put.

## Back up

The data is in two places, the database and the file storage. Stop the application first,
so that they match. The storage keeps file types in extended attributes, so copy it with a
tool that preserves them, as below.

```bash
docker compose stop app
docker compose exec -T db pg_dump -U birta --clean --if-exists birta > db.sql
docker run --rm --volumes-from "$(docker compose ps -q storage)" debian:stable-slim \
  tar --xattrs --xattrs-include='*' -C /data -c . > storage.tar
docker compose start app
```

Keep a copy of `.env` too: it holds the secrets of the instance.

## Restore

On an instance with the same `.env`:

```bash
docker compose stop app
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U birta birta < db.sql
docker run --rm -i --volumes-from "$(docker compose ps -q storage)" debian:stable-slim \
  tar --xattrs --xattrs-include='*' -C /data -x < storage.tar
docker compose start app
```
