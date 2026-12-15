import { JSDOM } from 'jsdom';
import { act } from 'react';
import type { Root } from 'react-dom/client';

export interface DomTestHarness {
  dom: JSDOM;
  container: HTMLElement;
  root: Root;
  cleanup: () => Promise<void>;
}

export async function mountTestElement(
  url = 'https://bbuhr.github.io/genset-exhaust-builder/#/login',
): Promise<DomTestHarness> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url,
    pretendToBeVisual: true,
  });

  const prevGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: globalThis.navigator,
    HTMLElement: globalThis.HTMLElement,
    HTMLInputElement: globalThis.HTMLInputElement,
    Event: globalThis.Event,
    MouseEvent: globalThis.MouseEvent,
    HashChangeEvent: globalThis.HashChangeEvent,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
      .IS_REACT_ACT_ENVIRONMENT,
  };

  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  Object.defineProperty(globalThis, 'HTMLElement', {
    value: dom.window.HTMLElement,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'HTMLInputElement', {
    value: dom.window.HTMLInputElement,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'Event', { value: dom.window.Event, configurable: true });
  Object.defineProperty(globalThis, 'MouseEvent', {
    value: dom.window.MouseEvent,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'HashChangeEvent', {
    value: dom.window.HashChangeEvent,
    configurable: true,
  });

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  return {
    dom,
    container,
    root,
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      dom.window.close();
      Object.defineProperty(globalThis, 'window', { value: prevGlobals.window, configurable: true });
      Object.defineProperty(globalThis, 'document', {
        value: prevGlobals.document,
        configurable: true,
      });
      Object.defineProperty(globalThis, 'navigator', {
        value: prevGlobals.navigator,
        configurable: true,
      });
      Object.defineProperty(globalThis, 'HTMLElement', {
        value: prevGlobals.HTMLElement,
        configurable: true,
      });
      Object.defineProperty(globalThis, 'HTMLInputElement', {
        value: prevGlobals.HTMLInputElement,
        configurable: true,
      });
      Object.defineProperty(globalThis, 'Event', { value: prevGlobals.Event, configurable: true });
      Object.defineProperty(globalThis, 'MouseEvent', {
        value: prevGlobals.MouseEvent,
        configurable: true,
      });
      Object.defineProperty(globalThis, 'HashChangeEvent', {
        value: prevGlobals.HashChangeEvent,
        configurable: true,
      });
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
        prevGlobals.IS_REACT_ACT_ENVIRONMENT;
    },
  };
}

export async function setInputValue(input: HTMLInputElement, value: string): Promise<void> {
  const win = input.ownerDocument.defaultView!;
  const nativeSetter = Object.getOwnPropertyDescriptor(
    win.HTMLInputElement.prototype,
    'value',
  )?.set;
  await act(async () => {
    nativeSetter?.call(input, value);
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    input.dispatchEvent(new win.Event('change', { bubbles: true }));
  });
}

export async function flushPromises(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
