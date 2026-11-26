CREATE TABLE s3_cleanup (
  object_key VARCHAR(512) PRIMARY KEY,
  delete_after TIMESTAMP NOT NULL,
  INDEX (delete_after)
) ENGINE=InnoDB;

ALTER TABLE private_files
  ADD COLUMN object_key VARCHAR(512) UNIQUE,
  MODIFY content MEDIUMBLOB NULL,
  ADD CONSTRAINT private_file_storage CHECK ((content IS NULL) <> (object_key IS NULL));
