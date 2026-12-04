-- Phase 8: stock image imports (Openverse) run as tracked jobs on the video queue.
ALTER TYPE "JobType" ADD VALUE 'IMPORT_ASSET';
