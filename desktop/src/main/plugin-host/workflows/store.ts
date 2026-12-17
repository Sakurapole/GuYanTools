import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { WorkflowDefinition, WorkflowRun } from '@/contracts/plugin_workflow';

export interface WorkflowState {
  version: 1;
  definitions: WorkflowDefinition[];
  runs: WorkflowRun[];
}
export interface WorkflowStore {
  load(): Promise<WorkflowState | undefined>;
  save(state: WorkflowState): Promise<void>;
}

/** The directory is chosen by the main process. No caller-supplied id becomes a path. */
export class FileWorkflowStore implements WorkflowStore {
  private readonly file: string;
  constructor(private readonly directory: string) {
    this.file = join(directory, 'plugin-workflows-v1.json');
  }
  async load(): Promise<WorkflowState | undefined> {
    try {
      return JSON.parse(await readFile(this.file, 'utf8')) as WorkflowState;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }
  async save(state: WorkflowState) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const temporary = this.file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temporary, JSON.stringify(state), { flag: 'wx', mode: 0o600 });
      await rename(temporary, this.file);
    } finally {
      await rm(temporary, { force: true });
    }
  }
}
