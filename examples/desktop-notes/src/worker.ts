import type {
  PluginRuntimeApi,
  PluginDesktopCardContext,
  PluginDesktopCardView,
} from '@guyantools/plugin-sdk';

export async function activate(api: PluginRuntimeApi) {
  await api.commands.register(
    'guyantools.desktop-notes.read',
    async (input): Promise<PluginDesktopCardView> => {
      const instance = input as PluginDesktopCardContext;
      return instance.text?.trim() ? { body: instance.text } : { message: '双击此处填写便签' };
    }
  );
  await api.lifecycle.ready();
}
