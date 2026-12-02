import React, { useEffect, useRef, useState } from 'react';
import { Excalidraw, exportToBlob, exportToSvg, type AppState, type BinaryFiles, type ExcalidrawElement, type ExcalidrawImperativeAPI } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import './ReactApp.css';

type Scene = { elements: readonly ExcalidrawElement[]; appState: Partial<AppState>; files: BinaryFiles };
function encode(bytes: Uint8Array) { let value = ''; for (let index = 0; index < bytes.length; index += 0x8000) value += String.fromCharCode(...bytes.subarray(index, index + 0x8000)); return btoa(value); }
function decode(value: string) { return Uint8Array.from(atob(value), (char) => char.charCodeAt(0)); }
function saveAsText(value: string, fileName: string, mimeType: string) { return window.pluginAPI.knowledgeEditor?.exportFile({ bytesBase64: encode(new TextEncoder().encode(value)), fileName, mimeType }); }

export default function ReactApp() {
  const [scene, setScene] = useState<Scene | null>(null);
  const [version, setVersion] = useState(0);
  const [fileName, setFileName] = useState('drawing.excalidraw');
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState('正在读取');
  const [error, setError] = useState('');
  const sceneRef = useRef<Scene | null>(null);
  const initializedRef = useRef(false);
  const excalidrawApiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  useEffect(() => { void (async () => { try { const api = window.pluginAPI.knowledgeEditor; if (!api) throw new Error('KNOWLEDGE_EDITOR_API_UNAVAILABLE'); const asset = await api.readWorkingAsset(); const parsed = JSON.parse(new TextDecoder().decode(decode(asset.bytesBase64))) as { elements?: ExcalidrawElement[]; appState?: Partial<AppState>; files?: BinaryFiles }; const initial = { elements: parsed.elements || [], appState: parsed.appState || {}, files: parsed.files || {} }; sceneRef.current = initial; setScene(initial); setVersion(asset.version); setFileName(asset.fileName || 'drawing.excalidraw'); setStatus('已打开'); await api.setReady({ canEdit: true, canSave: true }); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setStatus('打开失败'); } })(); }, []);
  useEffect(() => {
    if (!scene) return;
    initializedRef.current = false;
    const firstFrame = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => { initializedRef.current = true; });
    });
    return () => window.cancelAnimationFrame(firstFrame);
  }, [scene]);
  useEffect(() => {
    const unsubscribe = window.pluginAPI.knowledgeEditor?.onLibraryImport((libraryUrl) => {
      void (async () => {
        try {
          const url = new URL(libraryUrl);
          if (url.protocol !== 'https:' || url.hostname !== 'libraries.excalidraw.com' || !url.pathname.startsWith('/libraries/')) {
            throw new Error('EXCALIDRAW_LIBRARY_URL_INVALID');
          }
          const response = await fetch(url, { credentials: 'omit', redirect: 'error' });
          if (!response.ok || new URL(response.url).origin !== 'https://libraries.excalidraw.com') {
            throw new Error('EXCALIDRAW_LIBRARY_DOWNLOAD_FAILED');
          }
          const library = await response.json() as { libraryItems?: unknown };
          if (!Array.isArray(library.libraryItems) || !library.libraryItems.length) {
            throw new Error('EXCALIDRAW_LIBRARY_FORMAT_INVALID');
          }
          await excalidrawApiRef.current?.updateLibrary({
            libraryItems: library.libraryItems as never[],
            merge: true,
            openLibraryMenu: true,
          });
          setStatus('已导入 Library');
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      })();
    });
    return unsubscribe;
  }, []);
  const changed = (elements: readonly ExcalidrawElement[], appState: AppState, files: BinaryFiles) => { const next = { elements, appState, files }; sceneRef.current = next; if (!initializedRef.current) return; if (!dirty) { setDirty(true); void window.pluginAPI.knowledgeEditor?.setDirty(true); } setStatus('有未保存更改'); };
  const save = async () => { const current = sceneRef.current; const api = window.pluginAPI.knowledgeEditor; if (!current || !api) return; try { const bytes = new TextEncoder().encode(JSON.stringify({ type: 'excalidraw', version: 2, source: 'guyantools', elements: current.elements, appState: current.appState, files: current.files }, null, 2)); const result = await api.saveWorkingAsset({ bytesBase64: encode(bytes), expectedVersion: version, fileName, mimeType: 'application/vnd.excalidraw+json' }); setVersion(result.version); const text = current.elements.map((item) => 'text' in item && typeof item.text === 'string' ? item.text.trim() : '').filter(Boolean).join('\n'); await api.saveDerivedContent({ contentText: text || 'Excalidraw diagram', contentMarkdown: text ? '# Excalidraw\n\n' + text : '# Excalidraw' }); setDirty(false); setStatus('已保存 v' + result.version); await api.setDirty(false); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } };
  const exportScene = async (kind: 'svg' | 'png') => { const current = sceneRef.current; const api = window.pluginAPI.knowledgeEditor; if (!current || !api) return; const exported = kind === 'svg' ? await exportToSvg({ elements: current.elements as any, appState: current.appState as AppState, files: current.files }) : await exportToBlob({ elements: current.elements as any, appState: current.appState as AppState, files: current.files, mimeType: 'image/png' }); const blob = kind === 'svg' ? new Blob([exported.outerHTML], { type: 'image/svg+xml' }) : exported; await api.exportFile({ bytesBase64: encode(new Uint8Array(await blob.arrayBuffer())), fileName: kind === 'svg' ? 'drawing.svg' : 'drawing.png', mimeType: kind === 'svg' ? 'image/svg+xml' : 'image/png' }); };
  return <main className="shell"><header><div><strong>Excalidraw</strong><span>{status} · v{version}</span></div><div className="actions"><button onClick={() => void save()} disabled={!dirty}>保存</button><button onClick={() => void saveAsText(JSON.stringify({ type: 'excalidraw', version: 2, source: 'guyantools', elements: sceneRef.current?.elements || [], appState: sceneRef.current?.appState || {}, files: sceneRef.current?.files || {} }, null, 2), 'drawing.excalidraw', 'application/json')}>JSON</button><button onClick={() => void exportScene('svg')}>SVG</button><button onClick={() => void exportScene('png')}>PNG</button></div></header>{error && <p className="error">{error}</p>}<section className="canvas">{scene && <Excalidraw excalidrawAPI={(api) => { excalidrawApiRef.current = api; }} initialData={scene as any} onChange={changed} UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false } }} />}</section></main>;
}
