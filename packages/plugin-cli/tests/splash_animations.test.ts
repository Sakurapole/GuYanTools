import { expect, it } from 'vitest';
import { manifestSchema } from '../src/index';

it('reserves editorPageId for editable splash contributions', () => {
  const items = manifestSchema().properties.contributes.properties.splashAnimations.items;
  expect(items).toMatchObject({
    required: ['id', 'title', 'entry'],
    properties: { editable: { type: 'boolean' }, editorPageId: { type: 'string' } },
    if: { required: ['editorPageId'] },
    then: { required: ['editable'], properties: { editable: { const: true } } },
  });
});
