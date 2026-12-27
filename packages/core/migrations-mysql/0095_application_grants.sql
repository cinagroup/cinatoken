-- One live pairing or grant per external principal. The nullable slot is released on revocation.
CREATE TABLE IF NOT EXISTS application_grants (
    id VARCHAR(36) PRIMARY KEY,
    consumer_origin VARCHAR(255) NOT NULL,
    consumer_subject VARCHAR(64) NOT NULL,
    live_slot VARCHAR(64) UNIQUE,
    user_id VARCHAR(600),
    workspace_id VARCHAR(600),
    subject_hash VARCHAR(71),
    confirmation_hash VARCHAR(71),
    billing_key_id VARCHAR(36),
    chat_enabled INTEGER NOT NULL DEFAULT 0 CHECK (chat_enabled IN (0, 1)),
    status VARCHAR(12) NOT NULL CHECK (status IN ('pending','approved','active','revoked')),
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    revoked_at BIGINT,
    CHECK ((chat_enabled = 1 AND billing_key_id IS NOT NULL) OR (chat_enabled = 0 AND billing_key_id IS NULL)),
    CHECK ((status = 'revoked' AND revoked_at IS NOT NULL AND live_slot IS NULL)
        OR (status <> 'revoked' AND revoked_at IS NULL AND live_slot IS NOT NULL)),
    CHECK (status NOT IN ('active','approved') OR
        (user_id IS NOT NULL AND workspace_id IS NOT NULL AND subject_hash IS NOT NULL)),
    CHECK ((status = 'approved' AND confirmation_hash IS NOT NULL)
        OR (status <> 'approved' AND confirmation_hash IS NULL))
    , INDEX application_grants_user_idx (user_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;


-- Claims contain no credentials, prompts, responses or usage estimates.
CREATE TABLE IF NOT EXISTS application_requests (
    id VARCHAR(36) PRIMARY KEY,
    grant_id VARCHAR(36) NOT NULL,
    created_at BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
