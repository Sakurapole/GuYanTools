import { createApp } from 'vue';
import App from './App.vue';
import '../main/global.css';
import '../main/assets/theme.scss';
import { applyAppSurface } from '../app_surface';

const query = new URLSearchParams(window.location.search);
if (query.get('surfaceMode') === 'liquid-glass') {
  applyAppSurface({
    theme: query.get('theme') === 'dark' ? 'dark' : 'light',
    surfaceMode: 'liquid-glass',
  });
}

createApp(App).mount('#splash-app');
