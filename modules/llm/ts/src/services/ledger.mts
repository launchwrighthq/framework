// The usage ledger: one row per attempt. `@launchwrighthq/llm/store` writes it to `llm_calls`.

/** One ledger row. Field names match the `llm_calls` columns in camel case. */
export interface LedgerRow {
  startedAt: Date;
  task: string;
  /** Always `chat` here. ai-media writes its rows with its kind, such as `stt`. */
  modality: 'chat';
  profile: string;
  driver: string;
  model: string;
  chainPosition: number;
  attempt: number;
  status: 'ok' | 'error';
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
  thinkingTokens?: number | null;
  images: number;
  requestChars: number;
  responseChars: number;
  audioMs?: number | null;
  latencyMs: number;
  /** USD. Null when the model has no price. */
  costUsd?: number | null;
  promptName?: string | null;
  promptHash?: string | null;
  tenantId?: string | null;
  actor?: string | null;
  jobId?: string | null;
  httpStatus?: number | null;
  errorKind?: string | null;
  error?: string | null;
  /** The stop reason of the answer, failed checks included. Null without an answer. */
  stopReason?: string | null;
}

/** Where ledger rows go. A project can bind its own sink. */
export interface LedgerSink {
  record(row: LedgerRow): Promise<void>;
}

/** Keeps rows in memory. For tests, and for an app without a database. */
export class MemoryLedger implements LedgerSink {
  readonly rows: LedgerRow[] = [];

  async record(row: LedgerRow): Promise<void> {
    this.rows.push(row);
  }
}
