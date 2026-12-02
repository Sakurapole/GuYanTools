/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import { extractDrawioText, parseDrawio, renderDrawio } from './drawio';

const xml = '<mxfile><diagram><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0" vertex="1" value="A"><mxGeometry x="10" y="20" width="100" height="50"/></mxCell><mxCell id="2" parent="0" vertex="1" value="B"><mxGeometry x="220" y="20" width="100" height="50"/></mxCell><mxCell id="3" parent="0" edge="1" source="1" target="2" value="go"/></root></mxGraphModel></diagram></mxfile>';

describe('Drawio safe reader', () => {
  it('derives searchable text without requiring a preview renderer', () => {
    expect(extractDrawioText(xml)).toEqual(['A', 'B', 'go']);
  });
  it('extracts nodes and edges without injecting the source XML', () => {
    const diagram = parseDrawio(xml);
    expect(diagram.nodes.map((node) => node.label)).toEqual(['A', 'B']);
    expect(diagram.edges[0]?.source).toBe('1');
    expect(renderDrawio(diagram)).toContain('<line');
  });

  it('rejects scripts, event handlers and external resource URLs', () => {
    expect(() => parseDrawio('<mxfile><script>alert(1)</script></mxfile>')).toThrow('DRAWIO_UNSAFE_XML');
    expect(() => parseDrawio('<mxfile><mxCell onclick="alert(1)"/></mxfile>')).toThrow('DRAWIO_UNSAFE_XML');
    expect(() => parseDrawio('<mxfile><mxCell href="https://evil.example/x"/></mxfile>')).toThrow('DRAWIO_UNSAFE_XML');
  });
});
