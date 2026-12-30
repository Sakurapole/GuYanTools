declare module 'linea-display' {
  export function screenOutput(
    source: HTMLCanvasElement,
    canvas: HTMLCanvasElement
  ): {
    resize(width: number, height: number): void;
    present(): void;
  };
}
declare module '*.css?raw' {
  const css: string;
  export default css;
}
