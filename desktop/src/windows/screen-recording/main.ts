import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { createApp } from 'vue';
import type { ScreenRecordingApi } from '@/contracts/screen_recording';
import '../main/assets/foundation.scss';
import '../main/assets/theme.scss';
import App from './App.vue';

declare global {
  interface Window {
    screenRecording: ScreenRecordingApi;
  }
}

createApp(App).mount('#screen-recording');
