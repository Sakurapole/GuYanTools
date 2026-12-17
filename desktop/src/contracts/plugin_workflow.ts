import type { PluginEventName } from '@guyantools/plugin-sdk';

export type WorkflowValue =
  null | string | boolean | number | WorkflowValue[] | { [key: string]: WorkflowValue };
export type WorkflowData = Record<string, WorkflowValue>;
export type WorkflowType = 'string' | 'boolean' | 'number' | 'object' | 'array';
export interface WorkflowInput {
  name: string;
  type: WorkflowType;
  required?: boolean;
  default?: WorkflowValue;
}
/** Dot paths start with input.<name>, event.data.<key> or nodes.<id> (the returned value). */
export type WorkflowBinding = { ref: string; type?: WorkflowType } | { value: WorkflowValue };
export type WorkflowMapping = Record<string, WorkflowBinding>;
export interface WorkflowCondition {
  left: WorkflowBinding;
  op: 'eq' | 'ne' | 'exists' | 'contains' | 'startsWith' | 'endsWith' | 'gt' | 'lt';
  right?: WorkflowBinding;
}
export type WorkflowTrigger =
  { type: 'manual' } | { type: 'event'; event: PluginEventName; inputs?: WorkflowMapping };
export interface WorkflowWrite {
  target: WorkflowBinding;
  conflict: 'fail' | 'rename' | 'overwrite' | 'skip';
}
export interface WorkflowNode {
  id: string;
  title?: string;
  type: 'command' | 'capability' | 'condition' | 'map';
  pluginId?: string;
  commandId?: string;
  capabilityId?: string;
  operation?: string;
  dependsOn?: string[];
  when?: WorkflowCondition;
  inputs?: WorkflowMapping;
  write?: WorkflowWrite;
  retries?: number;
  timeoutMs?: number;
  onError?: 'stop' | 'continue';
  position?: { x: number; y: number };
}
export interface WorkflowDefinition {
  version: 1;
  id: string;
  name: string;
  enabled: boolean;
  trigger: WorkflowTrigger;
  inputs?: WorkflowInput[];
  nodes: WorkflowNode[];
  outputs?: WorkflowMapping;
  timeoutMs?: number;
}
export interface WorkflowValidation {
  valid: boolean;
  errors: string[];
  order: string[];
}
export type WorkflowRunStatus =
  'running' | 'succeeded' | 'failed' | 'cancelled' | 'timed-out' | 'partial';
export interface WorkflowNodeRun {
  nodeId: string;
  status: WorkflowRunStatus | 'skipped';
  attempts: number;
  startedAt: number;
  finishedAt?: number;
  error?: string;
}
export interface WorkflowRun {
  id: string;
  workflowId: string;
  name: string;
  mode: 'manual' | 'trial' | 'event';
  status: WorkflowRunStatus;
  startedAt: number;
  finishedAt?: number;
  nodes: WorkflowNodeRun[];
  error?: string;
  /** Explicitly mapped outputs are available in memory only. */
  outputs?: WorkflowData;
}
/** Renderer access through window.pluginHostApi.workflows. Run IDs are polled with getRun. */
export interface PluginWorkflowApi {
  listDefinitions(): Promise<WorkflowDefinition[]>;
  saveDefinition(definition: WorkflowDefinition): Promise<WorkflowDefinition>;
  deleteDefinition(id: string): Promise<boolean>;
  validate(definition: WorkflowDefinition): Promise<WorkflowValidation>;
  run(id: string, inputs?: WorkflowData): Promise<string>;
  /** Executes an unsaved graph with normal authorization and write confirmations. */
  trial(definition: WorkflowDefinition, inputs?: WorkflowData): Promise<string>;
  cancel(runId: string): Promise<boolean>;
  listRuns(workflowId?: string): Promise<WorkflowRun[]>;
  getRun(runId: string): Promise<WorkflowRun | undefined>;
}
