import type { ModelCallUsage, TrafficContext } from "../shared/model-calls";
import type { ModelProvider } from "../shared/provider-contracts";

export type ProviderTransport = (url: string, init: RequestInit) => Promise<Response>;
export type InspectProviderExchange = NonNullable<Parameters<ModelProvider["answer"]>[2]>;
export interface BinaryResponse { filename: string; mediaType: string }

export interface ResponseMetadata {
  requestId?: string;
  usage?: ModelCallUsage;
}

export interface ServerEvent {
  data: string;
  json?: unknown;
}

export interface ResponseMetadataReader {
  headers(headers: Headers): ResponseMetadata;
  json(body: unknown): ResponseMetadata | undefined;
  event(event: ServerEvent, url: URL): (ResponseMetadata & { terminal?: boolean }) | undefined;
}

export interface WebSocketCaptureEvents {
  start(url: URL, protocols: string[]): void;
  open(): void;
  send(frame: string): void;
  receive(frame: string | ArrayBuffer, metadata?: ResponseMetadata): void;
  close(code: number, reason: string): void;
}

export interface TrafficOrigin extends TrafficContext {
  feature: string;
  provider?: import("../shared/model-catalog").ModelProviderId;
  initiator?: string;
  binaryResponse?: BinaryResponse;
  responseMetadata?: ResponseMetadataReader;
}

export interface ProviderTrafficRecorder {
  request<T>(transport: ProviderTransport, origin: TrafficOrigin, save: InspectProviderExchange | undefined,
    run: (capture: { transport: ProviderTransport; inspect: InspectProviderExchange }) => Promise<T>): Promise<T>;
  speechSocket<T>(origin: TrafficOrigin, key: string, signal: AbortSignal,
    run: (events: WebSocketCaptureEvents, active: AbortSignal) => Promise<T>): Promise<T>;
  local<T>(origin: TrafficOrigin, save: InspectProviderExchange | undefined,
    run: (inspect: InspectProviderExchange, signal: AbortSignal) => T | Promise<T>, signal?: AbortSignal): Promise<T>;
}
