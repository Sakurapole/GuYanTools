export type NativeCoreEngine = 'native-process' | 'node-api';

export interface PluginNativeCoreArtifact {
  path: string;
  sha256: string;
}

export interface PluginNativeCoreDeclaration {
  engine: NativeCoreEngine;
  protocolVersion: number;
  minNodeApi?: number;
  methods: string[];
  artifacts: Record<string, PluginNativeCoreArtifact>;
}

export interface NativeCoreInvokeInput {
  method: string;
  payload?: unknown;
}

export interface NativeCoreApi {
  invoke<T = unknown>(method: string, payload?: unknown): Promise<T>;
  onEvent(listener: (event: { channel: string; payload?: unknown; sequence?: number }) => void): () => void;
}

export interface NativeDocumentCoreSnapshot {
  sessionId: string;
  version: number;
  hash: string;
  sizeBytes: number;
}

export interface NativeDocumentCoreChange {
  sessionId: string;
  range: { start: number; end: number };
  removed: string;
  inserted: string;
  version: number;
  hash: string;
}

export interface NativeDocumentCoreApi {
  open: (input: {
    sessionId: string;
    bytesBase64: string;
    fileName?: string;
    mimeType?: string;
  }) => Promise<NativeDocumentCoreSnapshot>;
  readRange: (sessionId: string, start: number, end: number) => Promise<string>;
  applyEdit: (
    sessionId: string,
    range: { start: number; end: number },
    inserted: string
  ) => Promise<NativeDocumentCoreChange>;
  snapshot: (sessionId: string) => Promise<NativeDocumentCoreSnapshot>;
  markSaved: (sessionId: string) => Promise<NativeDocumentCoreSnapshot>;
  close: (sessionId: string) => Promise<void>;
}

/** Typed document-model facade for an embedded nativeCore editor. It never opens a window. */
export function createNativeDocumentCoreApi(nativeCore: NativeCoreApi): NativeDocumentCoreApi {
  return {
    open: (input) => nativeCore.invoke('document.open', input),
    readRange: (sessionId, start, end) =>
      nativeCore.invoke('document.read-range', { sessionId, start, end }),
    applyEdit: (sessionId, range, inserted) =>
      nativeCore.invoke('document.apply-edit', { sessionId, range, inserted }),
    snapshot: (sessionId) => nativeCore.invoke('document.snapshot', { sessionId }),
    markSaved: (sessionId) => nativeCore.invoke('document.mark-saved', { sessionId }),
    close: (sessionId) => nativeCore.invoke('document.close', { sessionId }),
  };
}

function isSafeRelativeArtifactPath(value: unknown) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 240 &&
    !value.includes('\0') &&
    !/^([a-z]:[\\/]|[\\/])/.test(value) &&
    !value.split(/[\\/]/).includes('..')
  );
}

export function validateNativeCoreDeclaration(value: unknown): asserts value is PluginNativeCoreDeclaration {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('PLUGIN_NATIVE_CORE_INVALID');
  }
  const input = value as Partial<PluginNativeCoreDeclaration>;
  if (!['native-process', 'node-api'].includes(String(input.engine))) {
    throw new Error('PLUGIN_NATIVE_CORE_ENGINE_INVALID');
  }
  if (input.protocolVersion !== 1 || !Array.isArray(input.methods) || input.methods.length === 0) {
    throw new Error('PLUGIN_NATIVE_CORE_PROTOCOL_INVALID');
  }
  if (
    input.methods.some(
      (method) => typeof method !== 'string' || !/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/.test(method)
    )
  ) {
    throw new Error('PLUGIN_NATIVE_CORE_METHOD_INVALID');
  }
  if (input.engine === 'node-api' && (!Number.isSafeInteger(input.minNodeApi) || input.minNodeApi! < 8)) {
    throw new Error('PLUGIN_NATIVE_CORE_NODE_API_INVALID');
  }
  if (!input.artifacts || typeof input.artifacts !== 'object' || Array.isArray(input.artifacts)) {
    throw new Error('PLUGIN_NATIVE_CORE_ARTIFACTS_INVALID');
  }
  const artifacts = input.artifacts as Record<string, unknown>;
  if (Object.keys(artifacts).length === 0) throw new Error('PLUGIN_NATIVE_CORE_ARTIFACTS_INVALID');
  for (const artifact of Object.values(artifacts)) {
    if (
      !artifact ||
      typeof artifact !== 'object' ||
      !isSafeRelativeArtifactPath((artifact as PluginNativeCoreArtifact).path) ||
      typeof (artifact as PluginNativeCoreArtifact).sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/i.test((artifact as PluginNativeCoreArtifact).sha256)
    ) {
      throw new Error('PLUGIN_NATIVE_CORE_ARTIFACT_INVALID');
    }
  }
}
