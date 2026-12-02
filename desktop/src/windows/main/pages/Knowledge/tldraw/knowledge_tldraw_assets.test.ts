import { describe, expect, it } from 'vitest';
import { knowledgeTldrawAssetUrls } from './knowledge_tldraw_assets';

describe('knowledge tldraw assets', () => {
  it('serves Chinese translations and fonts from bundled local assets', () => {
    expect(knowledgeTldrawAssetUrls.translations['zh-cn']).toBeTruthy();
    expect(knowledgeTldrawAssetUrls.translations['zh-cn']).not.toContain('cdn.tldraw.com');
    expect(
      Object.values(knowledgeTldrawAssetUrls.fonts).every(
        (url) => Boolean(url) && !url.includes('cdn.tldraw.com')
      )
    ).toBe(true);
  });
});
