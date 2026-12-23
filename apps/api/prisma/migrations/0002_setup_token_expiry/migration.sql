-- The setup token printed at boot stops working after 24 h; `openglazier setup-token` issues a new one.
ALTER TABLE "instance_settings" ADD COLUMN "setup_token_expires_at" TIMESTAMPTZ;
