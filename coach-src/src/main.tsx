import { render } from 'preact';
import './styles/tokens.css';
import './styles/base.css';
import './styles/kit.css';
import './styles/charts.css';
import './styles/screens.css';
import { App } from './app';
import { inClaude } from './store/backend';
import { boot, initRouter } from './store/store';

initRouter();
render(<App />, document.getElementById('app')!);
void boot();

// Offline support for the home-screen install. Inside Claude the platform serves the page, and service workers are off.
if (!inClaude() && 'serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {}); });
}
