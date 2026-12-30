import { h } from 'vue';
import type { AggregatorStore } from '../store';
import App from './App.vue';
import css from './styles.css?raw';

export function createMainPage(store: AggregatorStore) {
  return {
    default: () => h(App, { store }),
    css,
  };
}
