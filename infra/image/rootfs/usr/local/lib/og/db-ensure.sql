-- Run as postgres by the migrate service and og-restore; :pw is the generated db-password.
SELECT 'CREATE ROLE openglazier LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'openglazier')\gexec
ALTER ROLE openglazier PASSWORD :'pw';
SELECT 'CREATE DATABASE openglazier OWNER openglazier' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'openglazier')\gexec
