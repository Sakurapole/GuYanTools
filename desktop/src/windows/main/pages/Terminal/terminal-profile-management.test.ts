import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const terminalPage = readFileSync(resolve(process.cwd(), 'src/windows/main/pages/Terminal/TerminalPage.vue'), 'utf8');
const sshSidebar = readFileSync(resolve(process.cwd(), 'src/windows/main/pages/Terminal/SshSidebarTab.vue'), 'utf8');
const settingsPage = readFileSync(resolve(process.cwd(), 'src/windows/main/pages/Settings.vue'), 'utf8');
const toolbar = readFileSync(resolve(process.cwd(), 'src/windows/main/pages/Terminal/TerminalToolbar.vue'), 'utf8');
const viewport = readFileSync(resolve(process.cwd(), 'src/windows/main/pages/Terminal/TerminalViewport.vue'), 'utf8');
const profileDialog = readFileSync(resolve(process.cwd(), 'src/windows/main/pages/Terminal/TerminalProfileDialog.vue'), 'utf8');
const sshDialog = readFileSync(resolve(process.cwd(), 'src/windows/main/pages/Terminal/SshProfileDialog.vue'), 'utf8');
const broker = readFileSync(resolve(process.cwd(), '../multi_platform_core/src/bin/guyantools_terminal_broker.rs'), 'utf8');
const brokerLauncher = readFileSync(resolve(process.cwd(), 'src/main/terminal/elevated_broker.ts'), 'utf8');

describe('terminal profile management surface', () => {
  it('keeps local profile CRUD out of Settings', () => {
    expect(settingsPage).not.toContain('saveLocalTerminalProfile');
    expect(settingsPage).not.toContain('terminal-profile-editor');
  });

  it('uses terminal-page context menus for local and SSH profiles', () => {
    expect(terminalPage).toContain('openLocalProfileContextMenu');
    expect(terminalPage).toContain("label: '通过管理员打开'");
    expect(terminalPage).toContain('createSession(profile.id, true)');
    expect(terminalPage).toContain('TerminalProfileDialog');
    expect(sshSidebar).toContain('profileContextMenu');
    expect(sshSidebar).toContain('contextmenu');
    expect(toolbar).not.toContain("icon: 'background'");
    expect(toolbar).not.toContain("label: '背景'");
  });

  it('keeps layout save/open silent and adds terminal viewport spacing', () => {
    expect(terminalPage).not.toContain("notifySuccess(`${saved.name} 已保存");
    expect(terminalPage).not.toContain("notifySuccess(`${layout.name} 已打开");
    expect(terminalPage).toContain("console.warn('[terminal-layout] Failed to open layout:'");
    expect(viewport).toContain('terminal-viewport__host-frame');
    expect(viewport).toContain('padding: 3px;');
  });

  it('does not add an outer margin around terminal viewport variants', () => {
    expect(terminalPage).not.toContain('margin: 2px;\n  width: calc(100% - 4px);');
    expect(terminalPage).toContain('margin: 0;\n  width: 100%;\n  height: 100%;');
  });

  it('uses the full personalization surface inside both profile editors', () => {
    expect(profileDialog).toContain('UiPersonalizationConfig');
    expect(profileDialog).toContain("enabled-features=\"['color', 'image', 'video', 'opacity', 'blur', 'textColor']\"");
    expect(profileDialog).toContain('form.background.video');
    expect(profileDialog).toContain('tpd-background-preview');
    expect(profileDialog).toContain('toRaw(background)');
    expect(sshDialog).toContain('UiPersonalizationConfig');
    expect(sshDialog).toContain("enabled-features=\"['color', 'image', 'video', 'opacity', 'blur', 'textColor']\"");
    expect(sshDialog).toContain('backgroundVideo');
    expect(sshDialog).toContain('sp-background-preview');
  });

  it('does not expose the elevated broker console window', () => {
    expect(broker).toContain('windows_subsystem = "windows"');
    expect(brokerLauncher).toContain("'-WindowStyle', 'Hidden'");
  });
});