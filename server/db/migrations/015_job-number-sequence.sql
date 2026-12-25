CREATE TABLE job_number_sequence (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_number INTEGER NOT NULL CHECK (last_number >= 1040)
) STRICT;

INSERT INTO job_number_sequence (id, last_number) VALUES (1, 1040);
