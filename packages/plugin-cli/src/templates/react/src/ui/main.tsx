import { Children, isValidElement, type ReactNode } from 'react';
import type { RemoteNode } from '@guyantools/plugin-sdk';

// The worker has no DOM. This small example maps static JSX to Remote UI v1.
export function createPage(): RemoteNode {
  let id = 0;
  function toNode(element: ReactNode): RemoteNode {
    if (!isValidElement<{ children?: ReactNode }>(element) || typeof element.type !== 'string')
      throw new Error('Expected a static JSX element');
    const node: RemoteNode = { id: ++id, tag: element.type };
    const { children } = element.props;
    if (typeof children === 'string') node.text = children;
    else node.children = Children.toArray(children).map(toNode);
    return node;
  }
  return toNode(
    <main>
      <h1>GuYanTools Plugin</h1>
      <p>React plugin is ready.</p>
    </main>
  );
}
