CREATE TABLE gridlock.dashboard_snapshots (
    network bigint NOT NULL CHECK (network = 296),
    observed_at timestamptz NOT NULL,
    snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object' AND snapshot->>'mode' = 'TESTNET'),
    PRIMARY KEY (network, observed_at)
);

CREATE TABLE gridlock.transaction_intents (
    intent_id text PRIMARY KEY,
    chain_id bigint NOT NULL CHECK (chain_id IN (296, 11155111)),
    signer text NOT NULL CHECK (signer ~ '^0x[0-9a-f]{40}$'),
    nonce bigint NOT NULL CHECK (nonce >= 0),
    fingerprint text NOT NULL CHECK (fingerprint ~ '^0x[0-9a-f]{64}$'),
    tx_hash text NOT NULL CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
    state text NOT NULL CHECK (state IN ('PREPARED', 'SUBMITTED', 'CONFIRMED', 'REVERTED')),
    signed_tx text CHECK (signed_tx ~ '^0x[0-9a-f]+$'),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((state IN ('CONFIRMED', 'REVERTED')) = (signed_tx IS NULL)),
    UNIQUE (chain_id, signer, nonce),
    UNIQUE (chain_id, tx_hash)
);

CREATE TABLE gridlock.settlement_audits (
    settlement_hash text PRIMARY KEY CHECK (settlement_hash ~ '^0x[0-9a-f]{64}$'),
    topic text NOT NULL CHECK (topic ~ '^0\.0\.[1-9][0-9]*$'),
    transaction_id text NOT NULL UNIQUE,
    sequence bigint CHECK (sequence > 0),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE gridlock.settlement_plans (
    batch_id text PRIMARY KEY CHECK (batch_id ~ '^0x[0-9a-f]{64}$'),
    operation_hash text NOT NULL CHECK (operation_hash ~ '^0x[0-9a-f]{64}$'),
    snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object' AND snapshot->>'mode' = 'TESTNET')
);
