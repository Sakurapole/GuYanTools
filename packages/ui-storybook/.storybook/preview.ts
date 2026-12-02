import '@guyantools/ui-core/tokens.css';
import '@guyantools/ui-core/overlay.css';
import { defineCustomElements } from '@guyantools/ui-core/loader';
import type { Preview } from '@storybook/web-components-vite';

defineCustomElements();

const preview: Preview = {
  parameters: {
    layout: 'centered',
    controls: { expanded: true },
    actions: { argTypesRegex: '^on[A-Z].*' },
  },
  tags: ['!autodocs'],
  globalTypes: {
    theme: {
      description: 'Shared UI theme',
      defaultValue: 'light',
      toolbar: {
        icon: 'paintbrush',
        items: ['light', 'dark'],
        title: 'Theme',
      },
    },
  },
  decorators: [
    (story, context) => {
      const theme = context.globals.theme === 'dark' ? 'dark' : 'light';
      document.documentElement.classList.remove('light', 'dark');
      document.documentElement.classList.add(theme);
      document.body.style.margin = '0';
      document.body.style.minHeight = '100vh';
      document.body.style.backgroundColor = 'var(--gt-color-background)';
      document.body.style.color = 'var(--gt-color-text)';
      return story();
    },
  ],
};

export default preview;
