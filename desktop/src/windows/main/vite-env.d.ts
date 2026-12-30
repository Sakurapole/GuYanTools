/// <reference types="vite/client" />

interface Window {
  syncApi?: import('@/contracts/sync').SyncApi;
}

declare module 'gasp';
declare module '*.vue';
declare module 'fs-extra';
declare module 'pixi.js/unsafe-eval' {}
