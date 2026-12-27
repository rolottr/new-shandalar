/**
 * New Shandalar — Slim Boot Controller (`src/main.ts`).
 *
 * Configures hashed immutable asset resolvers at boot, mounts Title immediately
 * with zero Pack-0/PixiJS/WASM/BGM overhead, guards `vite:preloadError`, and
 * dynamically lazy-loads `src/routes/campaign.ts` on player action.
 */

import './styles/theme.css';

import { audioManager, setAudioUrlResolver } from './audio/index.ts';
import { cardArtLoader } from './cards/index.ts';
import {
  dataAssetUrl,
  getAudioUrls,
  getPack0CardsTxtUrl,
  getPack0DisplayUrl,
  getPack0ManifestUrl,
  getPackRevision,
  type ManaColor,
  type NewCampaignOptions,
} from './contracts/index.ts';
import { mountTitleScreen } from './screens/title-screen.ts';
import type { ScreenHandle } from './screens/ui-helpers.ts';
import { campaignStore } from './state/campaign-store.ts';
import type { CampaignRouter } from './routes/campaign.ts';

const PRELOAD_RELOAD_KEY = 'new-shandalar:preload-reload-v1';

function wireImmutableAssetResolvers(): void {
  setAudioUrlResolver((id) => {
    const urls = getAudioUrls(id);
    return {
      ogg: urls.ogg ?? urls.primary,
      m4a: urls.m4a ?? urls.primary,
    };
  });
  cardArtLoader.setPackRevision(getPackRevision());
  cardArtLoader.setDataUrlResolvers({
    manifestUrl: getPack0ManifestUrl,
    cardsTxtUrl: getPack0CardsTxtUrl,
    displayUrl: () => getPack0DisplayUrl() ?? dataAssetUrl('pack0-display.json'),
  });
}

function installPreloadErrorGuard(): void {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    void (async () => {
      try {
        if (campaignStore.getState()) {
          await campaignStore.commitSave();
        }
      } catch {
        // Best-effort save before guarded reload
      }
      try {
        if (window.sessionStorage.getItem(PRELOAD_RELOAD_KEY) !== '1') {
          window.sessionStorage.setItem(PRELOAD_RELOAD_KEY, '1');
          window.location.reload();
        }
      } catch {
        // Storage blocked — let route error banner offer manual retry
      }
    })();
  });

  // Clear reload flag after a healthy boot so future deployments can recover cleanly
  window.setTimeout(() => {
    try {
      window.sessionStorage.removeItem(PRELOAD_RELOAD_KEY);
    } catch {
      // Ignore storage errors
    }
  }, 8000);
}

class ShandalarBootController {
  readonly root: HTMLElement;
  readonly audio = audioManager;

  private navGen = 0;
  private titleHandle: ScreenHandle | null = null;
  private campaignRouter: CampaignRouter | null = null;
  private campaignRouterPromise: Promise<CampaignRouter> | null = null;
  private routeErrorEl: HTMLElement | null = null;
  private transitionBusy = false;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  nextNavGen(): number {
    this.navGen += 1;
    return this.navGen;
  }

  isCurrentNavGen(gen: number): boolean {
    return this.navGen === gen;
  }

  clearRouteError(): void {
    if (this.routeErrorEl) {
      this.routeErrorEl.remove();
      this.routeErrorEl = null;
    }
  }

  showRouteError(message: string, onRetry?: () => void): void {
    this.clearRouteError();
    const bar = document.createElement('div');
    bar.className = 'stone-frame shandalar-route-error';
    bar.setAttribute('role', 'alert');

    const msgSpan = document.createElement('span');
    msgSpan.textContent = message;
    bar.appendChild(msgSpan);

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '6px';
    actions.style.flexShrink = '0';

    if (onRetry) {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'ornate-btn ornate-btn--primary';
      retryBtn.textContent = 'Retry';
      retryBtn.addEventListener('click', () => {
        this.clearRouteError();
        onRetry();
      });
      actions.appendChild(retryBtn);
    }

    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'ornate-btn';
    reloadBtn.textContent = 'Reload';
    reloadBtn.addEventListener('click', () => {
      window.location.reload();
    });
    actions.appendChild(reloadBtn);

    bar.appendChild(actions);
    document.body.appendChild(bar);
    this.routeErrorEl = bar;
  }

  private unmountTitle(): void {
    if (this.titleHandle) {
      this.titleHandle.destroy();
      this.titleHandle = null;
    }
  }

  private getCampaignRouter(): Promise<CampaignRouter> {
    if (this.campaignRouter) return Promise.resolve(this.campaignRouter);
    if (!this.campaignRouterPromise) {
      this.campaignRouterPromise = import('./routes/campaign.ts')
        .then(({ CampaignRouter: RouterCtor }) => {
          const router = new RouterCtor({
            root: this.root,
            audio: this.audio,
            nextNavGen: () => this.nextNavGen(),
            isCurrentNavGen: (g) => this.isCurrentNavGen(g),
            onReturnToTitle: () => this.showTitle(),
            showRouteError: (msg, retry) => this.showRouteError(msg, retry),
            clearRouteError: () => this.clearRouteError(),
          });
          this.campaignRouter = router;
          return router;
        })
        .catch((err) => {
          this.campaignRouterPromise = null;
          throw err;
        });
    }
    return this.campaignRouterPromise;
  }

  private async runTitleTransition(
    action: (router: CampaignRouter) => Promise<void>,
    retryFn: () => void,
    label: string,
  ): Promise<void> {
    if (this.transitionBusy) return;
    this.transitionBusy = true;
    this.clearRouteError();
    const gen = this.nextNavGen();
    try {
      const router = await this.getCampaignRouter();
      if (!this.isCurrentNavGen(gen)) return;
      this.unmountTitle();
      await action(router);
    } catch (err) {
      if (!this.isCurrentNavGen(gen)) return;
      const msg = err instanceof Error ? err.message : `Failed to open ${label}.`;
      this.showRouteError(`Could not open ${label}: ${msg}`, retryFn);
    } finally {
      this.transitionBusy = false;
    }
  }

  async start(): Promise<void> {
    await campaignStore.initFromStorage();
    await this.showTitle();
  }

  async showTitle(): Promise<void> {
    const gen = this.nextNavGen();
    this.clearRouteError();
    if (this.campaignRouter) {
      this.campaignRouter.unmountCurrent();
    }
    this.unmountTitle();
    // Do NOT start overworld BGM on idle Title (avoids unnecessary 400KB+ music fetch on Title/Quick Duel)
    this.audio.playMusic(null);

    const saves = await campaignStore.listSaves();
    if (!this.isCurrentNavGen(gen)) return;

    this.titleHandle = mountTitleScreen({
      container: this.root,
      audio: this.audio,
      saves,
      onContinueSave: async (saveId) => {
        await this.runTitleTransition(
          (router) => router.continueSave(saveId),
          () => {
            void this.runTitleTransition(
              (router) => router.continueSave(saveId),
              () => {},
              'saved campaign',
            );
          },
          'saved campaign',
        );
      },
      onStartNewCampaign: async (options: NewCampaignOptions) => {
        await this.runTitleTransition(
          (router) => router.startNewCampaign(options),
          () => {
            void this.runTitleTransition(
              (router) => router.startNewCampaign(options),
              () => {},
              'new campaign',
            );
          },
          'new campaign',
        );
      },
      onImportSave: async (rawJson) => {
        await this.runTitleTransition(
          (router) => router.importSave(rawJson),
          () => {},
          'imported save',
        );
      },
      onQuickDuel: async (color: ManaColor = 'R') => {
        await this.runTitleTransition(
          (router) => router.launchQuickDuel(color),
          () => {
            void this.runTitleTransition(
              (router) => router.launchQuickDuel(color),
              () => {},
              'Quick Duel',
            );
          },
          'Quick Duel',
        );
      },
      onOpenDeckBuilder: async () => {
        await this.runTitleTransition(
          (router) => router.openTitleDeckBuilder(),
          () => {
            void this.runTitleTransition(
              (router) => router.openTitleDeckBuilder(),
              () => {},
              'Deck Builder',
            );
          },
          'Deck Builder',
        );
      },
    });
  }
}

async function bootstrap(): Promise<void> {
  wireImmutableAssetResolvers();
  installPreloadErrorGuard();

  const root = document.getElementById('app');
  if (!root) {
    throw new Error('Missing #app mount root');
  }

  try {
    const app = new ShandalarBootController(root);
    await app.start();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    root.innerHTML = `
      <main class="boot-shell">
        <div class="stone-frame boot-card">
          <h1 class="boot-title">NEW SHANDALAR</h1>
          <p style="color:var(--ember-glow);margin:0">Startup failed: ${message}</p>
        </div>
      </main>
    `;
  }
}

void bootstrap();
