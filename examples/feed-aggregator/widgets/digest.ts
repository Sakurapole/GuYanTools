import { h } from 'vue';
import type { AggregatorStore } from '../src/store';
import DigestCard from '../src/ui/DigestCard.vue';
import css from '../src/ui/digest-card.css?raw';

export { DigestCard as default, css };

export function createDigest(store: AggregatorStore, fixedSource = false) {
  return {
    default: () => h(DigestCard, { store, fixedSource }),
    css,
  };
}
