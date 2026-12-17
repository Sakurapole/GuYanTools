import { constants } from 'node:fs';
import { copyFile, lstat, mkdtemp, readdir, realpath, rename, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { dialog } from 'electron';
import { PLUGIN_EVENT_PERMISSIONS } from '@guyantools/plugin-sdk';
import { FileWorkflowStore, WorkflowEngine, type WorkflowInvocation } from './workflows';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import type { HostServiceRegistry } from './host_services';
import { PluginApiError } from './plugin_api_error';

type Files = HostServiceRegistry['files'];
type Write = NonNullable<WorkflowInvocation['write']>;
const policies = {
  fail: '冲突时中止',
  rename: '冲突时重命名',
  skip: '冲突时跳过',
  overwrite: '覆盖同名文件',
};
function denied(): never {
  throw new PluginApiError('PERMISSION_DENIED', 'WORKFLOW_NOT_AUTHORIZED');
}

// Grant ownership, lifetime and access mode belong to FileGrantService. A grant
// in a graph cannot be inherited from a different provider or used as a path.
async function checkReads(
  files: Files,
  record: InstalledPluginRecord,
  payload: WorkflowInvocation['payload']
) {
  const owner = record.manifest.id;
  const reads = record.approvedPermissions.includes('files.read');
  let count = 0;
  async function checkGrant(id: unknown, relative: unknown) {
    if (
      !reads ||
      typeof id !== 'string' ||
      ++count > 64 ||
      typeof relative !== 'string' ||
      !relative ||
      relative.includes(':')
    )
      denied();
    const root = files.resolve(owner, id, '.', 'read');
    const target = files.resolve(owner, id, relative, 'read');
    const [base, actual] = await Promise.all([realpath(root), realpath(target)]);
    const tail = path.relative(base, actual);
    if (path.isAbsolute(tail) || tail === '..' || tail.startsWith('..' + path.sep)) denied();
    files.resolve(owner, id, relative, 'read');
  }
  async function visit(value: unknown): Promise<void> {
    if (!value || typeof value !== 'object') return;
    if (Object.hasOwn(value, 'rootPath')) denied();
    const data = value as Record<string, unknown>;
    for (const [name, field] of Object.entries(data)) {
      if (/(?:grant|grantId)$/i.test(name)) await checkGrant(field, data.targetPath ?? '.');
      else await visit(field);
    }
  }
  await visit(payload);
}

async function destination(files: Files, pluginId: string, write: Write) {
  if (!Object.hasOwn(policies, write.conflict)) denied();
  const root = files.resolve(pluginId, write.target, '.', 'write');
  const info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink()) denied();
  return { root: await realpath(root), dev: info.dev, ino: info.ino };
}

async function publish(
  source: string,
  root: string,
  leaf: string,
  conflict: Write['conflict'],
  signal: AbortSignal
) {
  const { name, ext } = path.parse(leaf);
  for (let index = 0; index < 100; index++) {
    signal.throwIfAborted();
    const target = path.join(root, index ? name + ' (' + index + ')' + ext : leaf);
    // rename replaces the entry itself, never writes through a destination symlink.
    if (conflict === 'overwrite') return rename(source, target);
    try {
      return await copyFile(source, target, constants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || conflict === 'fail') throw error;
      if (conflict === 'skip') return;
    }
  }
  denied();
}

export function createWorkflowRuntime(options: {
  directory: string;
  workspace: string;
  services: HostServiceRegistry;
  record: (id: string) => InstalledPluginRecord | undefined;
  invokeCapability: (input: WorkflowInvocation) => Promise<unknown>;
}) {
  const { workspace, services } = options;
  const approvals = new WeakMap<AbortSignal, Awaited<ReturnType<typeof destination>>>();
  const authorize = async (input: WorkflowInvocation) => {
    await services.workspace.requireActive(workspace);
    input.signal.throwIfAborted();
    const record = options.record(input.pluginId);
    if (!record?.enabled || record.manifest.id !== input.pluginId || record.status !== 'enabled')
      denied();
    const command = record.manifest.contributes.commands?.find((c) => c.id === input.commandId);
    const capability = record.manifest.capabilities.find(
      (c) => c.id === input.capabilityId || record.manifest.id + '.' + c.id === input.capabilityId
    );
    const contract =
      input.operation && capability?.operations.includes(input.operation)
        ? capability.operationContracts?.[input.operation]
        : undefined;
    const metadata = input.type === 'command' ? command : contract;
    const automation =
      input.type === 'command'
        ? command?.visibility === 'automation'
        : contract?.automation === true;
    const writes = metadata?.writes === true;
    const allowed = record.approvedPermissions;
    const domain = input.eventName && PLUGIN_EVENT_PERMISSIONS[input.eventName];
    if (
      !automation ||
      !allowed.includes('commands.execute') ||
      (input.mode === 'event' &&
        (!input.eventName ||
          !allowed.includes('background.run') ||
          (domain && !allowed.includes(domain)))) ||
      (input.attempt > 1 && metadata?.idempotent !== true) ||
      Object.hasOwn(input.payload, 'write') ||
      writes !== !!input.write
    )
      denied();
    await checkReads(services.files, record, input.payload);
    // Workflow inputs may carry a directory grant as a scalar. Only interpret it
    // as such when the operation declares file access and the field is a grant ID.
    for (const field of ['source', 'directory', 'image']) {
      const value = input.payload[field];
      if (
        typeof value === 'string' &&
        (contract?.providerPermissions?.includes('files.read') ||
          (allowed.includes('files.read') && /^[a-f0-9-]{36}$/i.test(value)))
      ) {
        await checkReads(services.files, record, { grantId: value });
      }
    }
    if (input.write) {
      if (!allowed.includes('files.write')) denied();
      const dir = await destination(services.files, input.pluginId, input.write);
      const approved = approvals.get(input.signal);
      if (
        approved &&
        (approved.root !== dir.root || approved.dev !== dir.dev || approved.ino !== dir.ino)
      )
        denied();
    }
    return { automation, authorized: true, writes, idempotent: metadata?.idempotent === true };
  };
  async function dispatch(input: WorkflowInvocation, payload: WorkflowInvocation['payload']) {
    input.signal.throwIfAborted();
    if (input.type === 'capability') return options.invokeCapability({ ...input, payload });
    const response = await services.commandRouter.execute(
      input.pluginId,
      input.commandId!,
      payload,
      {
        source: 'automation',
        signal: input.signal,
        retry: input.attempt > 1 ? 'automatic' : undefined,
      }
    );
    return response.result;
  }
  return new WorkflowEngine({
    workspaceKey: workspace,
    store: new FileWorkflowStore(
      path.join(options.directory, createHash('sha256').update(workspace).digest('hex'))
    ),
    authorize,
    confirmWrite: async (input) => {
      if (!input.write) return false;
      const dir = await destination(services.files, input.pluginId, input.write);
      input.signal.throwIfAborted();
      const confirmation = await dialog.showMessageBox({
        type: 'question',
        message: '允许工作流写入指定目标？',
        detail: [
          input.pluginId,
          input.commandId || input.operation,
          dir.root,
          policies[input.write.conflict],
        ].join('\n'),
        buttons: ['取消', '允许这一次'],
        cancelId: 0,
        defaultId: 0,
        signal: input.signal,
      });
      if (confirmation.response !== 1 || input.signal.aborted) return false;
      approvals.set(input.signal, dir);
      return true;
    },
    invoke: async (input) => {
      await authorize(input);
      if (!input.write) return dispatch(input, input.payload);
      const approved = approvals.get(input.signal);
      if (!approved) denied();
      const { pluginId, signal, write } = input;
      // Give the operation a temporary output grant. Only the host publishes staged files.
      signal.throwIfAborted();
      const staging = await mkdtemp(path.join(approved.root, '.guyantools-workflow-'));
      let grantId: string | undefined;
      try {
        grantId = services.files.create(pluginId, {
          purpose: 'workflow-output',
          accessMode: 'write',
          rootPath: staging,
          maxBytes: 512 * 1024 * 1024,
          expiresAt: new Date(Date.now() + 120000).toISOString(),
        }).id;
        const result = await dispatch(input, {
          ...input.payload,
          write: { target: grantId, conflict: write.conflict },
        });
        services.files.revoke(pluginId, grantId);
        grantId = undefined;
        const outputs = await readdir(staging, { withFileTypes: true });
        if (
          outputs.length > 64 ||
          outputs.some((e) => !e.isFile() || path.basename(e.name) !== e.name)
        )
          denied();
        for (const entry of outputs) {
          const source = path.join(staging, entry.name);
          const stat = await lstat(source);
          if (!stat.isFile() || stat.nlink !== 1) denied();
          await authorize(input);
          await publish(source, approved.root, entry.name, write.conflict, signal);
        }
        return result;
      } finally {
        approvals.delete(input.signal);
        try {
          if (grantId) services.files.revoke(pluginId, grantId);
        } finally {
          if (
            path.dirname(staging) === approved.root &&
            path.basename(staging).startsWith('.guyantools-workflow-')
          )
            await rm(staging, { recursive: true, force: true });
        }
      }
    },
    onError: (code) => console.warn('[Workflow]', code),
  });
}
