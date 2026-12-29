import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComponentType } from 'react';
import { api, ApiError } from './api';
import type { Bundle, ChatMessage, Lane, Me, Provider, Tab, World } from './types';
import { AgeGate } from './components/AgeGate';
import { AgentChat } from './components/AgentChat';
import { GameLab } from './components/GameLab';
import { HerPanel } from './components/HerPanel';
import { AdminLoginDialog } from './components/AdminLoginDialog';
import { LaneToggle } from './components/LaneToggle';
import { chatHerLook } from './herStyle';
import type { HerView } from './herWardrobe';
import { useHerStyle } from './useHerStyle';
import { NodePanel } from './components/NodePanel';
import { Character2DStage } from './components/Character2DStage';
import { RigStudio } from './components/RigStudio';
import { Scene3D } from './components/Scene3D';
import { SettingsPanel } from './components/SettingsPanel';
import type { SettingsView } from './components/SettingsPanel';
import { WorldBook } from './components/WorldBook';
import { WorldCreator } from './components/WorldCreator';
import { BackdropIcon, BookIcon, ContextIcon, CubeIcon, HeartIcon, LockIcon, MonitorIcon, OrbitIcon, PlusIcon, ServerIcon, SlidersIcon, XIcon } from './components/Icons';
import { ContextWidget } from './components/ContextWidget';
import { browserContextStorage, readContextSlots, saveContextSlots } from './contextWidget';
import type { ContextSlots } from './contextWidget';
import { BackdropLayer } from './components/BackdropLayer';
import { BackdropPicker } from './components/BackdropPicker';
import { EditorPreviewPicker } from './components/EditorPreviewPicker';
import { useBackdrop } from './useBackdrop';
import { MOTION_PRESETS } from './rigging/motionLibrary';
import { emptyRigEditStats, transitionRigEditStats } from './rigging/rigStudioModel';
import type { RigEditStats } from './rigging/rigStudioModel';
import { watchReducedMotion } from './sceneAnimation';
import type { RigCharacter2D } from './rigging/character2d';
import type { RigPlayback, RigSource } from './rigging/types';

const EMPTY_ME: Me = {
  verified: false,
  age: null,
  lane: 'sfw',
  nsfwUnlocked: false,
  minAge: 21,
  admin: false,
  plan: 'preview',
};

const TABS: Array<{ id: Tab; label: string; Icon: ComponentType<{ size?: number }> }> = [
  { id: 'studio', label: 'Studio', Icon: OrbitIcon },
  { id: 'her', label: 'Her', Icon: HeartIcon },
  { id: 'world', label: 'World', Icon: BookIcon },
  { id: 'game', label: 'Game', Icon: CubeIcon },
  { id: 'node', label: 'Node', Icon: ServerIcon },
  { id: 'settings', label: 'Setup', Icon: SlidersIcon },
];

function loadChat(worldId: string): ChatMessage[] {
  try {
    const raw = localStorage.getItem(`hm_chat_${worldId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ChatMessage[]) : [];
  } catch {
    return [];
  }
}

function saveChat(worldId: string, messages: ChatMessage[]) {
  try {
    localStorage.setItem(`hm_chat_${worldId}`, JSON.stringify(messages.slice(-40)));
  } catch {
    /* storage full or blocked; chat still works for this session */
  }
}

function stamp() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [worlds, setWorlds] = useState<World[]>([]);
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [tab, setTab] = useState<Tab>('studio');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [showBackdrop, setShowBackdrop] = useState(false);
  const [showEditorPreview, setShowEditorPreview] = useState(false);
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const [showContext, setShowContext] = useState(false);
  const [contextSlots, setContextSlots] = useState<ContextSlots>({ active: '', old: '' });
  const [clock, setClock] = useState(stamp);
  const [settingsView, setSettingsView] = useState<SettingsView>('providers');
  const [rigSource, setRigSource] = useState<RigSource | null>(null);
  const [character2D, setCharacter2D] = useState<RigCharacter2D | null>(null);
  const [baselineRigSource, setBaselineRigSource] = useState<RigSource | null>(null);
  const [rigEditStats, setRigEditStats] = useState<RigEditStats>(emptyRigEditStats);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [rigPlayback, setRigPlayback] = useState<RigPlayback>({ animationName: '', presetId: null, playing: !reducedMotion, speed: 1, loop: true });
  const [rigTime, setRigTime] = useState(0);
  const [seekRequest, setSeekRequest] = useState({ time: 0, revision: 0 });
  const abortRef = useRef<AbortController | null>(null);
  const herStyle = useHerStyle();
  const backdrop = useBackdrop();
  const [herView, setHerView] = useState<HerView>('look');

  const notify = useCallback((message: string) => setNotice(message), []);
  const closeCharacter2D = useCallback(() => setCharacter2D(null), []);

  useEffect(() => watchReducedMotion(window.matchMedia('(prefers-reduced-motion: reduce)'), (reduced) => {
    setReducedMotion(reduced);
    if (reduced) setRigPlayback((current) => ({ ...current, playing: false }));
  }), []);

  const applyRigSource = useCallback((next: RigSource, baseline = false) => {
    setRigSource(next);
    setRigEditStats((current) => transitionRigEditStats(current, { type: baseline ? 'replace' : 'append' }));
    setRigTime(0);
    if (baseline) setBaselineRigSource(next);
  }, []);

  const recordRigEdit = useCallback((delta: RigEditStats) => {
    setRigEditStats((current) => transitionRigEditStats(current, { type: 'edit', delta }));
  }, []);

  const loadDefaultRig = useCallback((next: RigSource) => {
    setRigSource((current) => current ?? next);
    setBaselineRigSource((current) => current ?? next);
    setRigTime(0);
    setRigPlayback((current) => current.animationName || current.presetId
      ? current
      : { ...current, animationName: next.clips[0]?.name ?? '' });
  }, []);

  const resetRig = useCallback(() => {
    setRigEditStats((current) => transitionRigEditStats(current, { type: 'reset' }));
    if (!baselineRigSource) return;
    setRigSource(baselineRigSource);
    setRigTime(0);
    setSeekRequest((current) => ({ time: 0, revision: current.revision + 1 }));
    setRigPlayback({ animationName: baselineRigSource.clips[0]?.name ?? '', presetId: null, playing: !reducedMotion, speed: 1, loop: true });
  }, [baselineRigSource, reducedMotion]);

  const seekRig = useCallback((time: number) => {
    setRigTime(time);
    setSeekRequest((current) => ({ time, revision: current.revision + 1 }));
  }, []);

  const finishRigPlayback = useCallback(() => {
    setRigPlayback((current) => ({ ...current, playing: false }));
  }, []);

  const handleError = useCallback((error: unknown) => {
    if (error instanceof ApiError) {
      if (error.status === 401) {
        setMe(EMPTY_ME);
        setBundle(null);
        setMessages([]);
        return;
      }
      setNotice(error.message);
      return;
    }
    setNotice('Something went wrong.');
  }, []);

  const openWorld = useCallback(async (id: string) => {
    const result = await api.world(id);
    setBundle(result.bundle);
    setMessages(loadChat(id));
    setSelectedId(null);
  }, []);

  const applyBundle = useCallback((next: Bundle) => {
    setBundle(next);
    setWorlds((prev) => prev.map((world) => (world.id === next.world.id ? next.world : world)));
  }, []);

  const refreshProviders = useCallback(async () => {
    const result = await api.providers();
    setProviders(result.providers);
  }, []);

  useEffect(() => {
    api
      .me()
      .then((result) => setMe(result.verified ? result : EMPTY_ME))
      .catch(() => setMe(EMPTY_ME));
  }, []);

  useEffect(() => {
    if (!me?.verified) return;
    let cancelled = false;
    (async () => {
      try {
        const [worldList, providerList] = await Promise.all([api.worlds(), api.providers()]);
        if (cancelled) return;
        setWorlds(worldList.worlds);
        setProviders(providerList.providers);
        if (worldList.worlds.length > 0) {
          await openWorld(worldList.worlds[0].id);
        } else {
          setBundle(null);
        }
      } catch (error) {
        handleError(error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [me?.verified, me?.lane, openWorld, handleError]);

  useEffect(() => {
    if (bundle) saveChat(bundle.world.id, messages);
  }, [messages, bundle]);

  // Context is kept per lane: adult context never rides along in the safe lane.
  useEffect(() => {
    if (!me?.verified) return;
    setContextSlots(readContextSlots(browserContextStorage(), me.lane));
  }, [me?.verified, me?.lane]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const timer = setInterval(() => setClock(stamp()), 1000);
    return () => clearInterval(timer);
  }, []);

  const switchLane = async (lane: Lane) => {
    if (!me || lane === me.lane) return;
    try {
      const updated = await api.setLane(lane);
      abortRef.current?.abort();
      setBundle(null);
      setMessages([]);
      setSelectedId(null);
      setTab((prev) => (prev === 'her' ? 'her' : 'studio'));
      setMe(updated);
    } catch (error) {
      handleError(error);
    }
  };

  const logout = async () => {
    try {
      await api.logout();
    } catch {
      /* the session is cleared locally either way */
    }
    setMe(EMPTY_ME);
    setWorlds([]);
    setBundle(null);
    setMessages([]);
    setProviders([]);
    setTab('studio');
  };

  const adminUnlocked = (next: Me) => {
    setMe(next);
    setShowAdminLogin(false);
    setTab('settings');
    setSettingsView('gate');
    notify('Admin status bar unlocked.');
  };

  const lockAdmin = async () => {
    try {
      const next = await api.adminLock();
      setMe(next);
      notify('Admin locked. Member view restored.');
    } catch (error) {
      handleError(error);
    }
  };

  const handleSend = async (text: string, options: { context?: string } = {}) => {
    if (!bundle || busy) return;
    // Active context from the widget rides with every message (sent as the system-prompt block).
    const requestContext = options.context ?? contextSlots.active;
    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      ...(options.context ? { context: options.context } : {}),
    };
    const history = [...messages, userMessage];
    setMessages(history);
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const payload = history
        .filter((message) => !message.error)
        .map((message) => ({
          role: message.role === 'user' ? ('user' as const) : ('assistant' as const),
          content: message.content,
        }));
      const result = await api.chat(bundle.world.id, payload, requestContext, controller.signal);
      applyBundle(result.bundle);
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: result.reply,
          trace: result.trace,
        },
      ]);
      for (const action of result.actions ?? []) {
        if (action.type === 'open_tab') {
          setTab(action.tab);
          if (action.settingsView) setSettingsView(action.settingsView);
        }
      }
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') {
        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: 'assistant',
            content: 'Stopped. Work already written to the world is saved.',
          },
        ]);
      } else {
        const message = error instanceof ApiError ? error.message : 'The run failed.';
        setMessages((prev) => [
          ...prev,
          { id: crypto.randomUUID(), role: 'assistant', content: message, error: true },
        ]);
        if (error instanceof ApiError && error.status === 409) setTab('settings');
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const applyContext = (next: ContextSlots) => {
    if (!me) return;
    setContextSlots(next);
    saveContextSlots(browserContextStorage(), me.lane, next);
  };

  const clearContext = () => {
    applyContext({ active: '', old: '' });
    notify('Context cleared for this lane.');
  };

  // Context widget choice: "Send new" or "Send old" from the popup.
  const sendContext = (text: string, next: ContextSlots, note: string) => {
    if (!me) return;
    applyContext(next);
    setShowContext(false);
    if (bundle && !busy) {
      setTab('studio');
      void handleSend(note, { context: text });
      return;
    }
    notify(
      busy
        ? 'Context saved. The main agent is busy, so it goes with your next message.'
        : 'Context saved. Open a world and it goes with your next message.',
    );
  };

  const startStory = async (story: { title: string; logline: string; genre: string; lane: Lane; look?: string }) => {
    if (story.lane === 'nsfw' && me?.lane !== 'nsfw') {
      notify('Switch to the 21+ lane before you start an adult story.');
      return;
    }
    const logline = story.look
      ? `${story.logline}\n\nHer look: ${story.look}`.slice(0, 600)
      : story.logline;
    try {
      const result = await api.createWorld({
        title: story.title,
        logline,
        genre: story.genre,
        lane: story.lane,
      });
      setWorlds((prev) => [result.world, ...prev]);
      applyBundle(result.bundle);
      setMessages([]);
      setSelectedId(null);
      setTab('studio');
      notify(`“${story.title}” is open. The preset brief is in the world.`);
    } catch (error) {
      handleError(error);
    }
  };

  const importWorld = (next: Bundle) => {
    setWorlds((prev) => [next.world, ...prev]);
    applyBundle(next);
    setMessages([]);
    setSelectedId(null);
    setTab('world');
  };

  const finishCreatedWorld = (result: { world: World; bundle: Bundle }) => {
    setWorlds((prev) => [result.world, ...prev]);
    applyBundle(result.bundle);
    setMessages([]);
    setSelectedId(null);
    setShowNew(false);
    setTab('studio');
    notify('World and lorebook created.');
  };

  if (!me) {
    return (
      <div className="boot">
        <BackdropLayer settings={backdrop.settings} image={backdrop.image} />
        <span className="boot-mark" aria-hidden="true" />
        <p>Opening the studio…</p>
      </div>
    );
  }

  if (!me.verified) {
    return (
      <div data-lane="sfw">
        <BackdropLayer settings={backdrop.settings} image={backdrop.image} />
        <AgeGate onVerified={setMe} />
      </div>
    );
  }

  const worldProvider = bundle?.world.providerId
    ? providers.find((provider) => provider.id === bundle.world.providerId) || null
    : null;
  const activeProvider = bundle?.world.providerId
    ? worldProvider ? { ...worldProvider, model: bundle.world.model || '' } : null
    : providers.find((provider) => me.lane === 'nsfw' ? provider.activeAdult : provider.active) || null;
  const accent = '#FFD21E';
  const activeRigPreset = MOTION_PRESETS.find((preset) => preset.id === rigPlayback.presetId) ?? null;
  const herLook = chatHerLook(herStyle, me.lane);

  return (
    <div className="shell" data-lane={me.lane}>
      <BackdropLayer settings={backdrop.settings} image={backdrop.image} />

      <header className="topbar panel">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <div className="brand-text">
            <strong>HER-ME&rsquo;S</strong>
            <span>STUDIO</span>
          </div>
        </div>

        <div className="world-pick">
          <span className="pick-label">World</span>
          <select
            value={bundle?.world.id || ''}
            onChange={(event) => {
              if (event.target.value) void openWorld(event.target.value).catch(handleError);
            }}
            disabled={worlds.length === 0}
            aria-label="Open world"
          >
            {worlds.length === 0 && <option value="">No worlds yet</option>}
            {worlds.map((world) => (
              <option key={world.id} value={world.id}>
                {world.title}
                {world.lane === 'nsfw' ? ' · 21+' : ''}
              </option>
            ))}
          </select>
          <button
            className="btn icon"
            type="button"
            aria-label="New world"
            onClick={() => setShowNew(true)}
          >
            <PlusIcon />
          </button>
        </div>

        <button
          className="btn ghost small backdrop-open"
          type="button"
          aria-haspopup="dialog"
          onClick={() => setShowBackdrop(true)}
        >
          <BackdropIcon size={16} />
          Backdrop
        </button>

        <button
          className="btn ghost small editor-preview-open"
          type="button"
          aria-haspopup="dialog"
          onClick={() => setShowEditorPreview(true)}
        >
          <MonitorIcon size={16} />
          Editor preview
        </button>

        <button
          className="btn ghost small context-open"
          type="button"
          aria-haspopup="dialog"
          onClick={() => setShowContext(true)}
          title="Context widget for the main agent"
        >
          <ContextIcon size={16} />
          Context
          {contextSlots.active ? <i className="dot on" aria-hidden="true" /> : null}
        </button>

        <div className="top-spacer" />

        <LaneToggle lane={me.lane} onLane={switchLane} />

        <span className="age-chip" title="Age verified">
          {me.age} · verified
        </span>
        {me.admin ? (
          <button
            className="admin-chip admin-chip-btn"
            type="button"
            title="Admin session active"
            onClick={() => {
              setSettingsView('gate');
              setTab('settings');
            }}
          >
            ADMIN · HER-MES
          </button>
        ) : (
          <button
            className="btn ghost small admin-login-open"
            type="button"
            onClick={() => setShowAdminLogin(true)}
          >
            <LockIcon size={14} /> Admin
          </button>
        )}
      </header>

      <div className="body">
        <nav className="rail panel" aria-label="Sections">
          {TABS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              className={`rail-btn ${tab === id ? 'on' : ''}`}
              onClick={() => setTab(id)}
              aria-current={tab === id ? 'page' : undefined}
            >
              <Icon size={22} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <main className="main">
          {!bundle && tab !== 'settings' && tab !== 'her' ? (
            <div className="page-scroll">
              <section className="panel empty-world">
                <p className="eyebrow">Nothing open</p>
                <h1>Start a world</h1>
                <p>
                  {worlds.length === 0
                    ? 'Give the studio a name and a lane. Lore, cast, quests and a live 3D scene follow.'
                    : 'Pick a world above, or create a new one.'}
                </p>
                <button
                  className="btn primary"
                  type="button"
                  onClick={() => setShowNew(true)}
                >
                  <PlusIcon /> Create world
                </button>
              </section>
            </div>
          ) : null}

          {tab === 'her' && (
            <HerPanel
              me={me}
              notify={notify}
              onLane={switchLane}
              onStartStory={(story) => void startStory(story)}
              onOpenChat={() => setTab('studio')}
              view={herView}
              onView={setHerView}
            />
          )}

          {bundle && tab === 'studio' && (
            <div className="page-scroll studio-page">
            <div className="studio-grid">
              <AgentChat
                worldTitle={bundle.world.title}
                lane={me.lane}
                messages={messages}
                busy={busy}
                admin={me.admin}
                statusCharacter={
                  [...bundle.characters]
                    .filter((entry) => entry.status)
                    .sort((a, b) => String(b.status?.updatedAt || '').localeCompare(String(a.status?.updatedAt || '')))[0]
                  ?? bundle.characters[0]
                  ?? null
                }
                provider={activeProvider ? { label: activeProvider.label, model: activeProvider.model } : null}
                her={herLook}
                onDressHer={() => {
                  setHerView('wardrobe');
                  setTab('her');
                }}
                onSend={(text) => void handleSend(text)}
                onStop={() => abortRef.current?.abort()}
                onSettings={() => setTab('settings')}
                activeContext={contextSlots.active}
                onOpenContext={() => setShowContext(true)}
              />

              <section className="panel preview-panel">
                <header className="panel-head preview-head">
                  <div>
                    <p className="eyebrow">Live 3D · scene</p>
                    <h2>{bundle.world.title}</h2>
                  </div>
                  <span className="hint">drag to orbit</span>
                </header>

                <div className="preview-stage">
                  <Scene3D
                    key={me.lane}
                    objects={bundle.objects}
                    characters={bundle.characters}
                    accent={accent}
                    worldId={bundle.world.id}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                    rigSource={rigSource}
                    baselineRigSource={baselineRigSource}
                    onRigSource={loadDefaultRig}
                    onPlaybackFinished={finishRigPlayback}
                    onPlaybackTime={setRigTime}
                    showSkeleton={showSkeleton}
                    activePreset={activeRigPreset}
                    playback={rigPlayback}
                    seekRequest={seekRequest}
                  />
                  <Character2DStage character={character2D} onClose={closeCharacter2D} reducedMotion={reducedMotion} />
                  <div className="scene-chips">
                    <span className="chip on">
                      <i className="dot" /> LIVE
                    </span>
                    <span className="chip">{bundle.objects.length} nodes</span>
                    <span className="chip">{bundle.characters.length} cast</span>
                  </div>
                  <span className="stage-hint">drag · scroll · click a node</span>
                </div>

                <div className="preview-foot">
                  <div className="object-strip">
                    {bundle.objects.length === 0 && (
                      <span className="empty-note">No nodes yet. Ask the agent to place one.</span>
                    )}
                    {bundle.objects.map((object) => (
                      <button
                        key={object.id}
                        type="button"
                        className={`node-chip ${selectedId === object.id ? 'on' : ''}`}
                        onClick={() => setSelectedId(selectedId === object.id ? null : object.id)}
                      >
                        <i style={{ background: object.color }} />
                        {object.name}
                      </button>
                    ))}
                  </div>
                  <button className="btn ghost small" type="button" onClick={() => setTab('game')}>
                    Open game lab
                  </button>
                </div>
              </section>
            </div>
            <RigStudio
              source={rigSource}
              onSource={applyRigSource}
              onReset={resetRig}
              editStats={rigEditStats}
              onEdit={recordRigEdit}
              showSkeleton={showSkeleton}
              onShowSkeleton={setShowSkeleton}
              playback={rigPlayback}
              onPlayback={setRigPlayback}
              onSeek={seekRig}
              reducedMotion={reducedMotion}
              playbackTime={rigTime}
              onCharacter2D={setCharacter2D}
            />
            </div>
          )}

          {bundle && tab === 'world' && (
            <WorldBook
              key={bundle.world.id}
              bundle={bundle}
              lane={me.lane}
              admin={me.admin}
              reducedMotion={reducedMotion}
              onBundle={applyBundle}
              notify={notify}
            />
          )}

          {bundle && tab === 'game' && (
            <GameLab
              key={bundle.world.id}
              bundle={bundle}
              lane={me.lane}
              accent={accent}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onBundle={applyBundle}
              onAsk={(text) => {
                setTab('studio');
                void handleSend(text);
              }}
              notify={notify}
            />
          )}

          {bundle && tab === 'node' && (
            <NodePanel
              key={bundle.world.id}
              bundle={bundle}
              lane={me.lane}
              notify={notify}
              onSettings={() => setTab('settings')}
              onImport={importWorld}
            />
          )}

          {tab === 'settings' && (
            <SettingsPanel
              me={me}
              providers={providers}
              view={settingsView}
              onView={setSettingsView}
              onRefresh={refreshProviders}
              onLane={switchLane}
              onLogout={logout}
              onAdminLogin={() => setShowAdminLogin(true)}
              onAdminLock={lockAdmin}
              notify={notify}
            />
          )}
        </main>
      </div>

      {me.admin && (
        <footer className="statusbar">
          <span className="status-item">
            <i className={`dot ${activeProvider ? 'live' : ''}`} />
            {activeProvider ? 'Model set' : 'Harness idle'}
          </span>
          <span className="status-item">
            {activeProvider ? `${activeProvider.label} · ${activeProvider.model}` : 'No model connected'}
          </span>
          <span className="status-item">{bundle ? `${bundle.lore.length} lore` : '—'}</span>
          <span className="status-item">{bundle ? `${bundle.objects.length} scene nodes` : '—'}</span>
          <span className="status-item">
            {me.lane === 'nsfw' ? 'Adult lane · 21+' : 'Safe lane'}
          </span>
          <span className="status-item status-admin">ADMIN · HER-MES</span>
          <button className="status-lock" type="button" onClick={() => void lockAdmin()}>
            Lock
          </button>
          <span className="status-item status-time">{clock}</span>
        </footer>
      )}

      {notice && (
        <div className="toast panel" role="status">
          {notice}
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setNotice(null)}>
            <XIcon size={14} />
          </button>
        </div>
      )}

      {showBackdrop && (
        <BackdropPicker
          settings={backdrop.settings}
          image={backdrop.image}
          onApply={backdrop.apply}
          onClose={() => setShowBackdrop(false)}
        />
      )}

      {showEditorPreview && <EditorPreviewPicker onClose={() => setShowEditorPreview(false)} />}

      {showAdminLogin && (
        <AdminLoginDialog
          onClose={() => setShowAdminLogin(false)}
          onUnlocked={adminUnlocked}
        />
      )}

      {showContext && (
        <ContextWidget
          key={me.lane}
          lane={me.lane}
          slots={contextSlots}
          busy={busy}
          hasWorld={Boolean(bundle)}
          onSend={sendContext}
          onClear={clearContext}
          onClose={() => setShowContext(false)}
        />
      )}

      {showNew && (
        <WorldCreator
          sessionLane={me.lane}
          providers={providers}
          onClose={() => setShowNew(false)}
          onCreated={finishCreatedWorld}
        />
      )}
    </div>
  );
}
