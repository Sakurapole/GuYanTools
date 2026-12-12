import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { createPinia } from 'pinia';
import { createApp } from 'vue';
import { defineCustomElements } from '@guyantools/ui-core';
import OverlayApp from './OverlayApp.vue';

import './global.css';
import './assets/foundation.scss';
import './assets/theme.scss';
import '@guyantools/ui-core/tokens.css';

defineCustomElements();
const pinia = createPinia();
const app = createApp(OverlayApp);
app.use(pinia);
app.mount('#host-overlay');
