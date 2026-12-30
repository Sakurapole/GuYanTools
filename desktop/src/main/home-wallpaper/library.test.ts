import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  discoverProjects,
  playingWallpapers,
  previewBytes,
  readMonitors,
  resolveProject,
  validateProject,
} from './library';

let temporary: string;
let root: string;
let workshop: string;

beforeEach(async () => {
  temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'gt-wallpaper-test-'));
  root = path.join(temporary, 'steamapps', 'common', 'wallpaper_engine');
  workshop = path.join(temporary, 'steamapps', 'workshop', 'content', '431960');
  await fs.mkdir(path.join(root, 'bin'), { recursive: true });
});
afterEach(async () => {
  expect(path.dirname(temporary)).toBe(path.resolve(os.tmpdir()));
  expect(path.basename(temporary)).toMatch(/^gt-wallpaper-test-[a-zA-Z0-9]+$/);
  await fs.rm(temporary, { recursive: true, force: true });
});

async function project(dir: string, type: string, file: string, content: string, preview?: string) {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, 'project.json'),
    JSON.stringify({ title: path.basename(dir), type, file, preview })
  );
  if (content) await fs.writeFile(path.join(dir, content), 'dummy');
}

function state(monitor: string, file: string) {
  const uint = (value: number) => {
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32LE(value);
    return buffer;
  };
  const sized = (s: string) => Buffer.concat([uint(Buffer.byteLength(s)), Buffer.from(s)]);
  return Buffer.concat([
    sized('PLPV0005'),
    uint(1),
    sized('wallpaperconfig'),
    uint(1),
    sized(monitor),
    uint(4),
    sized(file),
    uint(0),
  ]);
}

describe('Wallpaper Engine library', () => {
  it('discovers only safe project types, handles packed scenes and never exposes local paths in the catalog', async () => {
    await project(path.join(workshop, '12345'), 'Scene', 'scene.json', 'scene.pkg', 'preview.jpg');
    await fs.writeFile(path.join(workshop, '12345', 'preview.jpg'), 'test image');
    await project(
      path.join(root, 'projects', 'myprojects', '自制'),
      'web',
      'index.html',
      'index.html',
      '../private.png'
    );
    await project(
      path.join(root, 'projects', 'defaultprojects', '湖泊'),
      'Video',
      'loop.mp4',
      'loop.mp4'
    );
    await project(path.join(workshop, 'program'), 'application', 'danger.exe', 'danger.exe');
    await project(path.join(workshop, 'nested'), 'scene', '../other/scene.json', 'scene.pkg');
    await project(path.join(workshop, 'invalid'), 'video', 'file.exe', 'file.exe');
    await project(path.join(workshop, 'broken'), 'video', 'gone.mp4', '');
    const projects = await discoverProjects(root);
    expect(projects.size).toBe(3);
    expect([...projects.values()].map((p) => p.info.kind).sort()).toEqual([
      'scene',
      'video',
      'web',
    ]);
    for (const p of projects.values()) {
      expect(p.info.id).toMatch(/^[a-f0-9]{64}$/);
      expect(JSON.stringify(p.info)).not.toContain('steamapps');
      if (p.info.kind === 'scene') expect((await previewBytes(p))?.toString()).toBe('test image');
      else expect(await previewBytes(p)).toBeUndefined();
    }
    const first = [...projects.values()][0];
    await fs.writeFile(
      first.manifest,
      JSON.stringify({ type: 'application', file: 'program.exe' })
    );
    await expect(validateProject(first)).rejects.toThrow('变更');
  });

  it('follows the active playlist entry and ignores stale playlist state after a manual change', async () => {
    const a = path.join(workshop, '1'),
      b = path.join(workshop, '2');
    await project(a, 'scene', 'scene.json', 'scene.pkg');
    await project(b, 'video', '夜晚.mp4', '夜晚.mp4');
    const projects = await discoverProjects(root);
    const id = (name: string) => [...projects.values()].find((p) => p.info.title === name)!.info.id;
    const config = async (playlist: boolean) =>
      fs.writeFile(
        path.join(root, 'config.json'),
        JSON.stringify({
          account: {
            general: {
              wallpaperconfig: {
                selectedwallpapers: {
                  Monitor0: {
                    file: path.join(a, 'scene.pkg'),
                    playlist: playlist
                      ? { items: [path.join(a, 'scene.pkg'), path.join(b, '夜晚.mp4')] }
                      : undefined,
                  },
                  Monitor1: { file: path.join(b, '夜晚.mp4') },
                  Monitor2: { file: 'D:/unrelated/file.exe' },
                },
              },
            },
          },
        })
      );
    await config(true);
    const bin = path.join(root, 'bin', 'playliststate.bin');
    await fs.writeFile(bin, state('Monitor0', path.join(b, '夜晚.mp4')));
    const first = await readMonitors(root, projects);
    expect(first).toEqual([
      { id: 'Monitor0', projectId: id('2') },
      { id: 'Monitor1', projectId: id('2') },
    ]);
    await config(false);
    const monitors = await readMonitors(root, projects);
    expect(monitors[0].projectId).toBe(id('1'));
    expect(
      resolveProject(
        { mode: 'sync', monitor: 'Monitor0' },
        { projects: [...projects.values()].map((p) => p.info), monitors }
      )?.title
    ).toBe('1');
    expect(
      resolveProject({ mode: 'project', projectId: 'unknown' }, { projects: [], monitors })
    ).toBeUndefined();
  });

  it('tolerates truncated and unknown playlist files', () => {
    const bytes = state('Monitor0', 'D:/壁纸/测试/scene.pkg');
    for (let len = 0; len < bytes.length - 4; len++)
      expect(playingWallpapers(bytes.subarray(0, len)).size).toBe(0);
    bytes.write('PLPV9999', 4);
    expect(playingWallpapers(bytes).size).toBe(0);
  });
});
