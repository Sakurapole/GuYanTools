import type { PluginEventName } from '@guyantools/plugin-sdk';
import type { WorkflowData, WorkflowRun, WorkflowWrite } from '@/contracts/plugin_workflow';
import type { WorkflowStore } from './store';

export interface WorkflowInvocation {
  workflowId: string;
  runId: string;
  nodeId: string;
  mode: WorkflowRun['mode'];
  eventName?: PluginEventName;
  pluginId: string;
  type: 'command' | 'capability';
  commandId?: string;
  capabilityId?: string;
  operation?: string;
  payload: WorkflowData;
  write?: { target: string; conflict: WorkflowWrite['conflict'] };
  signal: AbortSignal;
  attempt: number;
}
/** Derived only from the current manifest, approved permissions, workspace and resource grants. */
export interface WorkflowAuthorization {
  automation: boolean;
  authorized: boolean;
  writes: boolean;
  idempotent?: boolean;
}
export interface WorkflowEngineOptions {
  /** One trusted store and engine per workspace. */
  store: WorkflowStore;
  authorize(request: WorkflowInvocation): WorkflowAuthorization | Promise<WorkflowAuthorization>;
  /** Recheck the owner and grants at dispatch. Return the unwrapped JSON result. */
  invoke(request: WorkflowInvocation): Promise<unknown>;
  /** Show a host-owned prompt for the exact target and conflict policy. Missing means deny. */
  confirmWrite?(request: WorkflowInvocation): Promise<boolean>;
  workspaceKey?: string;
  onError?(code: string): void;
}
