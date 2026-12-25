ALTER TABLE stored_files ADD COLUMN job_id TEXT;

CREATE INDEX stored_files_job_id ON stored_files(job_id) WHERE job_id IS NOT NULL;
