CREATE TABLE employees (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  employee_number VARCHAR(40) NOT NULL UNIQUE,
  full_name VARCHAR(160) NOT NULL,
  designation VARCHAR(120) NOT NULL,
  department VARCHAR(120) NOT NULL,
  joining_date DATE NOT NULL,
  mobile VARCHAR(16) NOT NULL UNIQUE,
  emergency_contact VARCHAR(16),
  email VARCHAR(254),
  current_address TEXT,
  permanent_address TEXT,
  father_name VARCHAR(160),
  mother_name VARCHAR(160),
  marital_status ENUM('Married', 'Unmarried'),
  spouse_name VARCHAR(160),
  aadhaar_encrypted VARBINARY(64),
  declaration BOOLEAN NOT NULL DEFAULT FALSE,
  signature_date DATE,
  previous_employment BOOLEAN NOT NULL DEFAULT FALSE,
  pf_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  esic_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  employee_id INT UNSIGNED UNIQUE,
  mobile VARCHAR(16) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  role ENUM('HR', 'Admin', 'Employee') NOT NULL,
  password_hash VARCHAR(160) NOT NULL,
  FOREIGN KEY (employee_id) REFERENCES employees(id),
  CHECK ((role = 'Employee') = (employee_id IS NOT NULL))
) ENGINE=InnoDB;

CREATE TABLE sessions (
  token_hash BINARY(32) PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  expires_at DATETIME NOT NULL,
  INDEX (expires_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE candidates (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(160) NOT NULL,
  mobile VARCHAR(16) NOT NULL,
  email VARCHAR(254) NOT NULL,
  designation VARCHAR(120) NOT NULL,
  department VARCHAR(120) NOT NULL,
  interview_date DATE NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (interview_date)
) ENGINE=InnoDB;

CREATE TABLE interview_feedback (
  candidate_id INT UNSIGNED PRIMARY KEY,
  interview_date DATE NOT NULL,
  interviewer VARCHAR(160) NOT NULL,
  technical TINYINT UNSIGNED NOT NULL CHECK (technical BETWEEN 1 AND 5),
  communication TINYINT UNSIGNED NOT NULL CHECK (communication BETWEEN 1 AND 5),
  experience TINYINT UNSIGNED NOT NULL CHECK (experience BETWEEN 1 AND 5),
  overall_feedback TEXT NOT NULL,
  remarks TEXT,
  result ENUM('Selected', 'Rejected', 'Hold') NOT NULL,
  rejection_reason VARCHAR(100),
  other_explanation TEXT,
  FOREIGN KEY (candidate_id) REFERENCES candidates(id)
) ENGINE=InnoDB;

CREATE TABLE private_files (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  employee_id INT UNSIGNED,
  candidate_id INT UNSIGNED,
  kind VARCHAR(32) NOT NULL,
  slot SMALLINT UNSIGNED NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  content MEDIUMBLOB NOT NULL,
  preview_text MEDIUMTEXT,
  uploaded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  uploaded_by INT UNSIGNED NOT NULL,
  UNIQUE (employee_id, kind, slot),
  UNIQUE (candidate_id, kind, slot),
  FOREIGN KEY (employee_id) REFERENCES employees(id),
  FOREIGN KEY (candidate_id) REFERENCES candidates(id),
  FOREIGN KEY (uploaded_by) REFERENCES users(id),
  CHECK ((employee_id IS NULL) <> (candidate_id IS NULL))
) ENGINE=InnoDB;

CREATE TABLE leave_records (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  employee_id INT UNSIGNED NOT NULL,
  leave_type ENUM('CL', 'PL') NOT NULL,
  application_date DATE NOT NULL,
  from_date DATE NOT NULL,
  to_date DATE NOT NULL,
  reason TEXT NOT NULL,
  approved_management BOOLEAN NOT NULL,
  approved_hr BOOLEAN NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE (employee_id, leave_type, from_date, to_date),
  INDEX (from_date, to_date),
  FOREIGN KEY (employee_id) REFERENCES employees(id),
  CHECK (from_date <= to_date)
) ENGINE=InnoDB;

CREATE TABLE od_records (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  employee_id INT UNSIGNED NOT NULL,
  site VARCHAR(160) NOT NULL,
  from_date DATE NOT NULL,
  to_date DATE NOT NULL,
  approved_management BOOLEAN NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE (employee_id, site, from_date, to_date),
  INDEX (from_date, to_date),
  FOREIGN KEY (employee_id) REFERENCES employees(id),
  CHECK (from_date <= to_date)
) ENGINE=InnoDB;
