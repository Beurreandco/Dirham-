/** The frame around every screen: navigation, routing, and the states before the studio is open. */

import { useLayoutEffect, useRef } from 'preact/hooks';
import { BookOpen, CalendarDays, CloudOff, RefreshCw, Settings2, Sparkles, Sunrise, Users } from 'lucide-preact';
import { boot, navigate, retrySync, shallow, useStore } from './store/store';
import type { Page } from './store/types';
import { Button, Spinner, cx } from './ui/kit';
import { ArchScene, Mark, SunDisc } from './ui/motifs';
import { Overlays } from './ui/overlays';
import { AssistantScreen } from './screens/assistant';
import { CalendarScreen } from './screens/calendar';
import { ClientScreen } from './screens/client';
import { ClientsScreen } from './screens/clients';
import { LibraryScreen } from './screens/library';
import { LiveSession } from './screens/live';
import { Onboarding } from './screens/onboarding';
import { PrefsScreen } from './screens/prefs';
import { TodayScreen } from './screens/today';

const NAV: { page: Page; label: string; icon: typeof Users }[] = [
  { page: 'today', label: 'Today', icon: Sunrise },
  { page: 'clients', label: 'Clients', icon: Users },
  { page: 'calendar', label: 'Calendar', icon: CalendarDays },
  { page: 'library', label: 'Library', icon: BookOpen },
  { page: 'assistant', label: 'Assistant', icon: Sparkles },
];

const section = (page: Page): Page => (page === 'client' || page === 'live' ? 'clients' : page);

function SyncDot() {
  const sync = useStore(s => s.sync, shallow);
  const storage = useStore(s => s.storage);
  if (sync.error) return <button type="button" class="syncdot syncdot--bad" onClick={retrySync}><span class="dot" />Not saved · retry</button>;
  if (sync.pending) return <span class="syncdot syncdot--busy"><span class="dot" />Saving</span>;
  return <span class="syncdot"><span class="dot" />{storage === 'cloud' ? 'Saved to your account' : 'Saved on this device'}</span>;
}

function Rail() {
  const page = useStore(s => s.route.page);
  const studio = useStore(s => s.settings.studioName);
  const here = section(page);
  return (
    <nav class="rail" aria-label="Main">
      <div class="rail__brand">
        <div class="rowx rowx-8"><Mark size={26} /><span class="display t-h2">Sable</span></div>
        <span class="eyebrow truncate">{studio || 'Coaching studio'}</span>
      </div>
      {NAV.map(n => (
        <button key={n.page} type="button" class="rail__btn" aria-current={here === n.page ? 'page' : undefined} onClick={() => navigate({ page: n.page })}>
          <n.icon size={19} />{n.label}
        </button>
      ))}
      <div class="rail__spacer" />
      <SunDisc class="rail__motif" />
      <button type="button" class="rail__btn" aria-current={page === 'prefs' ? 'page' : undefined} onClick={() => navigate({ page: 'prefs' })}>
        <Settings2 size={19} />Preferences
      </button>
      <div class="rail__foot"><SyncDot /></div>
    </nav>
  );
}

function TabBar() {
  const page = useStore(s => s.route.page);
  const here = section(page);
  return (
    <nav class="tabbar" aria-label="Main">
      <div class="tabbar__inner">
        {NAV.map(n => (
          <button key={n.page} type="button" class="tabbar__btn" aria-current={here === n.page ? 'page' : undefined} onClick={() => navigate({ page: n.page })}>
            <n.icon size={20} /><span>{n.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}

function SyncBanner() {
  const sync = useStore(s => s.sync, shallow);
  if (!sync.error) return null;
  return (
    <div class="syncbar" role="alert">
      <CloudOff size={18} />
      <span class="grow">{sync.error}</span>
      {sync.fatal ? null : <Button size="sm" variant="inverse-line" onClick={retrySync}><RefreshCw size={14} />Retry</Button>}
    </div>
  );
}

function Shell() {
  const route = useStore(s => s.route, shallow);
  const main = useRef<HTMLElement>(null);
  useLayoutEffect(() => { main.current?.scrollTo(0, 0); }, [route.page, route.id]);
  const bare = route.page === 'live';
  let screen;
  switch (route.page) {
    case 'clients': screen = <ClientsScreen />; break;
    case 'client': screen = route.id ? <ClientScreen key={route.id} id={route.id} tab={route.tab} /> : <ClientsScreen />; break;
    case 'live': screen = route.id ? <LiveSession key={route.id} clientId={route.id} /> : <ClientsScreen />; break;
    case 'calendar': screen = <CalendarScreen />; break;
    case 'library': screen = <LibraryScreen tab={route.tab} />; break;
    case 'assistant': screen = <AssistantScreen />; break;
    case 'prefs': screen = <PrefsScreen />; break;
    default: screen = <TodayScreen />;
  }
  return (
    <div class={cx('shell', bare && 'shell--bare')}>
      {bare ? null : <Rail />}
      <main ref={main} class="shell__main" id="main">
        <SyncBanner />
        {screen}
      </main>
      {bare ? null : <TabBar />}
      <Overlays />
    </div>
  );
}

function Splash() {
  return (
    <div class="shell shell--bare">
      <div class="splash">
        <Mark size={44} />
        <span class="display t-title">Sable</span>
        <Spinner />
        <span class="t-small faint">Opening your studio</span>
      </div>
    </div>
  );
}

function BootError() {
  const message = useStore(s => s.bootError);
  return (
    <div class="shell shell--bare">
      <div class="splash">
        <ArchScene class="splash__art" />
        <h1 class="display t-h2">Your studio could not be opened</h1>
        <p class="muted" style={{ maxWidth: '36ch' }}>{message}</p>
        <Button variant="primary" onClick={() => void boot()}><RefreshCw size={16} />Try again</Button>
      </div>
      <Overlays />
    </div>
  );
}

export function App() {
  const state = useStore(s => s.boot);
  if (state === 'loading') return <Splash />;
  if (state === 'error') return <BootError />;
  if (state === 'onboarding') return <div class="shell shell--bare"><main class="shell__main"><Onboarding /></main><Overlays /></div>;
  return <Shell />;
}
