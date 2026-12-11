import { options, render } from 'preact';
import './styles/tokens.css';
import './styles/base.css';
import './styles/kit.css';
import './styles/charts.css';
import './styles/screens.css';
import { App } from './app';
import { inClaude } from './store/backend';
import { boot, initRouter } from './store/store';

/**
 * Preact 11 no longer turns numeric style values into pixels, so `style={{ height: 40 }}` would be
 * silently dropped. Restore that here, once, for every element (unitless properties are left alone).
 */
const UNITLESS = /^(-|f[lo].*[^se]$|g.{5,}[^ps]$|z|o[pr]|(W.{5})?[lL]i.*(t|mp)$|an|(bo|s).{4}Im|sca|m.{6}[ds]|ta|c.*[st]$|wido|ini|asp|fill|st)/;
const earlier = options.vnode;
options.vnode = vnode => {
  const props = vnode.props as { style?: unknown } | null;
  const style = typeof vnode.type === 'string' && props ? props.style : null;
  if (style && typeof style === 'object') {
    let fixed: Record<string, unknown> | null = null;
    for (const key in style as Record<string, unknown>) {
      const value = (style as Record<string, unknown>)[key];
      if (typeof value === 'number' && value !== 0 && !UNITLESS.test(key)) (fixed ??= { ...(style as Record<string, unknown>) })[key] = `${value}px`;
    }
    if (fixed) props!.style = fixed;
  }
  earlier?.(vnode);
};

initRouter();
render(<App />, document.getElementById('app')!);
void boot();

// Offline support for the home-screen install. Inside Claude the platform serves the page, and service workers are off.
if (!inClaude() && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {}); });
}
