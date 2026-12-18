/**
 * A browser-like global environment for component tests (no real browser).
 * scripts/panel-tests.mjs loads this before the test bundle, because the
 * bundle's external imports (react-dom) run before its own code, and
 * react-dom checks for a DOM when it loads (without one, typing in inputs
 * fires no onChange). Importing it again from a test does nothing.
 */
import { JSDOM } from 'jsdom';

const g = globalThis as Record<string, unknown>;
if (!g.window) setup();

function setup() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.localStorage = dom.window.localStorage;
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  g.Audio = dom.window.Audio;
  g.CustomEvent = dom.window.CustomEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;
}
