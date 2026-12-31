import type { ModelStatus } from "../shared/model-catalog";

type Credential = { key: string; signal: AbortSignal };

export interface ProviderCredentials {
  status(): ModelStatus;
  revision(): number;
  signal(): AbortSignal;
  credential(expected: unknown): Credential;
  currentCredential(): Credential;
}
