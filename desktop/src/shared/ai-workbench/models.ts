// Image parameter normalization adapted from Banacanvas (MIT), src/composables/useGenerationParams.ts.
// Capability filtering adapted from GPT Image Playground (MIT). See THIRD_PARTY.md for source revisions.
import type {
  AiCapability,
  AiImageDraft,
  AiModel,
  AiModelRef,
  AiProvider,
  AiProtocol,
} from '@/contracts/ai_workbench';

export function modelRefKey(ref?: AiModelRef): string {
  return ref ? JSON.stringify([ref.providerId, ref.modelId]) : '';
}
export function makeModel(id: string, name: string, ...capabilities: AiCapability[]): AiModel {
  return { id, name, capabilities, enabled: true };
}
export function defaultProviders(): AiProvider[] {
  return [
    {
      id: 'openai',
      name: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      protocol: 'openai',
      credential: 'none',
      enabled: true,
      models: [
        makeModel('gpt-5-mini', 'GPT-5 mini', 'chat', 'vision'),
        makeModel('gpt-image-2.6-flare', 'GPT Image 2.6 Flare', 'image', 'edit'),
        makeModel('gpt-image-2.6-sunburst', 'GPT Image 2.6 Sunburst', 'image', 'edit'),
        makeModel('gpt-image-2', 'GPT Image 2', 'image', 'edit'),
      ],
    },
    {
      id: 'google',
      name: 'Google Gemini',
      baseUrl: 'https://generativelanguage.googleapis.com',
      protocol: 'gemini',
      credential: 'none',
      enabled: true,
      models: [
        makeModel('gemini-3.5-flash', 'Gemini 3.5 Flash', 'chat', 'vision'),
        makeModel('gemini-nano-banana-3', 'Nano Banana 3', 'image', 'edit'),
        makeModel('gemini-3.1-flash-image', 'Nano Banana 2', 'image', 'edit'),
      ],
    },
  ];
}
export function permits(protocol: AiProtocol, capability: AiCapability) {
  if (protocol === 'chat') return capability === 'chat' || capability === 'vision';
  if (protocol === 'images') return capability === 'image' || capability === 'edit';
  return true;
}
export function availableModels(providers: AiProvider[], capability: 'chat' | 'image') {
  return providers.flatMap((provider) => {
    if (
      !provider.enabled ||
      provider.credential === 'none' ||
      !permits(provider.protocol, capability)
    )
      return [];
    return provider.models
      .filter((model) => model.enabled && model.capabilities.includes(capability))
      .map((model) => {
        const ref = { providerId: provider.id, modelId: model.id };
        return {
          provider,
          model,
          ref,
          value: modelRefKey(ref),
          label: provider.name + ' · ' + model.name,
        };
      });
  });
}
export function imageControls(protocol: AiProtocol, modelId: string) {
  const gemini = protocol === 'gemini';
  const isBanana3 = gemini && modelId === 'gemini-nano-banana-3';
  const formats = gemini ? ['16:9', '1:1', '3:4', '9:16'] : ['1536x1024', '1024x1024', '1024x1536'];
  const qualities = gemini
    ? isBanana3
      ? ['1K', '2K', '4K', '8K']
      : ['1K', '2K', '4K']
    : ['low', 'medium', 'high'];
  return { gemini, formats, qualities };
}
export function normalizeImageDraft(
  draft: AiImageDraft,
  provider: AiProvider,
  model: AiModel
): AiImageDraft {
  const options = imageControls(provider.protocol, model.id);
  const format = options.formats.includes(draft.format) ? draft.format : options.formats[0];
  const quality = options.qualities.includes(draft.quality) ? draft.quality : options.qualities[1];
  return { ...draft, model: { providerId: provider.id, modelId: model.id }, format, quality };
}
export function estimateImageOutput(
  provider: AiProvider,
  model: AiModel,
  draft: AiImageDraft
): string {
  // Standard image output only, public rate examples checked 2026-12-30. Never assume gateway prices.
  if (
    provider.protocol === 'gemini' &&
    provider.baseUrl === 'https://generativelanguage.googleapis.com' &&
    model.id === 'gemini-nano-banana-3'
  ) {
    return (
      { '1K': '0.034', '2K': '0.050', '4K': '0.113', '8K': '0.340' } as Record<string, string>
    )[draft.quality];
  }
  if (
    provider.protocol === 'openai' &&
    provider.baseUrl === 'https://api.openai.com/v1' &&
    ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'].includes(model.id) &&
    draft.format === '1024x1024' &&
    draft.quality === 'low'
  )
    return '0.025';
  return '';
}
export function defaultPreferences() {
  return {
    id: 'workspace' as const,
    studio: { prompt: '', format: '16:9', quality: '2K', references: [] as string[] },
  };
}
