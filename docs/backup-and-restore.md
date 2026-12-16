# Back up and restore the database

Render deletes a free Postgres database 30 days after it is created. Everything lives in it:
users, projects, scripts and, without an S3/R2 bucket, the video files themselves.

## Back up

1. Add two repository secrets (GitHub → Settings → Secrets and variables → Actions):
   - `DATABASE_URL`: the database's **External Database URL** from the Render dashboard.
   - `BACKUP_PASSPHRASE`: any long passphrase. Keep it somewhere safe.
2. Run **Actions → Back up the database → Run workflow**. It also runs every Monday.
3. Download the `ai-video-studio-….dump.gpg` artifact from the run (kept 30 days).

The repository is public, so the copy is encrypted (AES-256) before it is uploaded.

## Restore into a new database

```sh
gpg --decrypt ai-video-studio-YYYYMMDD-HHMM.dump.gpg > db.dump      # asks for the passphrase
pg_restore --no-owner --no-privileges --dbname "$NEW_DATABASE_URL" db.dump
```

Then point the Render service at the new database (`DATABASE_URL` in the avs-shared group) and
update the `DATABASE_URL` secret above.
