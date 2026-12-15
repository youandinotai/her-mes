import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComponentType, FormEvent } from 'react';
import { api, ApiError } from './api';
import type { Bundle, ChatMessage, Lane, Me, Provider, Tab, World } from './types';
import { AgeGate } from './components/AgeGate';
import { AgentChat } from './components/AgentChat';
import { GameLab } from './components/GameLab';
import { HerPanel } from './components/HerPanel';
import { NodePanel } from './components/NodePanel';
import { PetOverlay } from './components/PetOverlay';
import { Scene3D } from './components/Scene3D';
import { SettingsPanel } from './components/SettingsPanel';
import type { SettingsView } from './components/SettingsPanel';
import { WorldBook } from './components/WorldBook';
import { BookIcon, CubeIcon, HeartIcon, OrbitIcon, PlusIcon, ServerIcon, SlidersIcon, XIcon } from './components/Icons';
import { DEFAULT_PET, petById } from './pets';
import type { PetConfig, PetMood } from './pets';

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

function loadPetState(): { config: PetConfig; saved: boolean } {
  try {
    const raw = localStorage.getItem('hm_pet');
    if (!raw) return { config: DEFAULT_PET, saved: false };
    return {
      config: { ...DEFAULT_PET, ...(JSON.parse(raw) as Partial<PetConfig>) },
      saved: true,
    };
  } catch {
    return { config: DEFAULT_PET, saved: false };
  }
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
  const [newWorld, setNewWorld] = useState({ title: '', genre: '', logline: '', lane: 'sfw' as Lane });
  const [clock, setClock] = useState(stamp);
  const [settingsView, setSettingsView] = useState<SettingsView>('harness');
  const [initialPet] = useState(loadPetState);
  const [pet, setPet] = useState<PetConfig>(initialPet.config);
  const [petMood, setPetMood] = useState<PetMood>('idle');
  const wasBusyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const notify = useCallback((message: string) => setNotice(message), []);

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

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const timer = setInterval(() => setClock(stamp()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!me?.verified || !me.admin || initialPet.saved) return;
    setPet((prev) => ({ ...prev, enabled: true }));
  }, [me?.verified, me?.admin]);

  useEffect(() => {
    if (!me?.verified) return;
    try {
      localStorage.setItem('hm_pet', JSON.stringify(pet));
    } catch {
      /* the pet still runs for this session */
    }
  }, [pet, me?.verified]);

  useEffect(() => {
    if (!me?.admin || !pet.react) {
      wasBusyRef.current = false;
      setPetMood('idle');
      return;
    }
    if (busy) {
      wasBusyRef.current = true;
      setPetMood('working');
      return;
    }
    if (!wasBusyRef.current) return;
    wasBusyRef.current = false;
    const last = messages[messages.length - 1];
    if (last?.error) {
      setPetMood('sad');
      const sadTimer = setTimeout(() => setPetMood('idle'), 4800);
      return () => clearTimeout(sadTimer);
    }
    setPetMood('talking');
    const talkTimer = setTimeout(() => setPetMood('happy'), 2200);
    const restTimer = setTimeout(() => setPetMood('idle'), 5600);
    return () => {
      clearTimeout(talkTimer);
      clearTimeout(restTimer);
    };
  }, [busy, messages, me?.admin, pet.react]);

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

  const handleSend = async (text: string) => {
    if (!bundle || busy) return;
    const userMessage: ChatMessage = { id: crypto.randomUUID(), role: 'user', content: text };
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
      const result = await api.chat(bundle.world.id, payload, controller.signal);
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

  const openPetSettings = useCallback(() => {
    setSettingsView('pet');
    setTab('settings');
  }, []);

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

  const createWorld = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const result = await api.createWorld(newWorld);
      setWorlds((prev) => [result.world, ...prev]);
      applyBundle(result.bundle);
      setMessages([]);
      setSelectedId(null);
      setShowNew(false);
      setNewWorld({ title: '', genre: '', logline: '', lane: me?.lane || 'sfw' });
      setTab('studio');
      notify('World created.');
    } catch (error) {
      handleError(error);
    }
  };

  if (!me) {
    return (
      <div className="boot">
        <div className="backdrop" aria-hidden="true" />
        <span className="boot-mark" aria-hidden="true" />
        <p>Opening the studio…</p>
      </div>
    );
  }

  if (!me.verified) {
    return (
      <div data-lane="sfw">
        <div className="backdrop" aria-hidden="true" />
        <AgeGate onVerified={setMe} />
      </div>
    );
  }

  const activeProvider = providers.find((provider) => provider.active) || null;
  const accent = '#FFD21E';

  return (
    <div className="shell" data-lane={me.lane}>
      <div className="backdrop" aria-hidden="true" />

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
            onClick={() => {
              setNewWorld({ title: '', genre: '', logline: '', lane: me.lane });
              setShowNew(true);
            }}
          >
            <PlusIcon />
          </button>
        </div>

        <div className="top-spacer" />

        <div className="lane-switch" role="group" aria-label="Content lane">
          <button type="button" className={me.lane === 'sfw' ? 'on' : ''} onClick={() => void switchLane('sfw')}>
            SFW
          </button>
          <button
            type="button"
            className={me.lane === 'nsfw' ? 'on' : ''}
            onClick={() => void switchLane('nsfw')}
          >
            21+ ADULT
          </button>
        </div>

        <span className="age-chip" title="Age verified">
          {me.age} · verified
        </span>
        {me.admin && (
          <span className="admin-chip" title="Owner access: every feature is unlocked">
            ADMIN
          </span>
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
                    ? 'Give the studio a name and a lane. Lore, cast, quests and a live 3D blockout follow.'
                    : 'Pick a world above, or create a new one.'}
                </p>
                <button
                  className="btn primary"
                  type="button"
                  onClick={() => {
                    setNewWorld({ title: '', genre: '', logline: '', lane: me.lane });
                    setShowNew(true);
                  }}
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
            />
          )}

          {bundle && tab === 'studio' && (
            <div className="studio-grid">
              <AgentChat
                worldTitle={bundle.world.title}
                lane={me.lane}
                messages={messages}
                busy={busy}
                provider={activeProvider ? { label: activeProvider.label, model: activeProvider.model } : null}
                pet={me.admin && pet.voiceProxy && pet.enabled ? petById(pet.id) : null}
                petMood={petMood}
                onSend={(text) => void handleSend(text)}
                onStop={() => abortRef.current?.abort()}
                onSettings={() => setTab('settings')}
              />

              <section className="panel preview-panel">
                <header className="panel-head preview-head">
                  <div>
                    <p className="eyebrow">Live 3D · blockout</p>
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
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                  />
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
          )}

          {bundle && tab === 'world' && (
            <WorldBook
              key={bundle.world.id}
              bundle={bundle}
              lane={me.lane}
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
              pet={pet}
              onPet={setPet}
              view={settingsView}
              onView={setSettingsView}
              onRefresh={refreshProviders}
              onLane={switchLane}
              onLogout={logout}
              notify={notify}
            />
          )}
        </main>
      </div>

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
        <span className="status-item status-time">{clock}</span>
      </footer>

      {me.admin && tab !== 'her' && !(tab === 'settings' && settingsView === 'pet') && (
        <PetOverlay config={pet} mood={petMood} onOpen={openPetSettings} />
      )}

      {notice && (
        <div className="toast panel" role="status">
          {notice}
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setNotice(null)}>
            <XIcon size={14} />
          </button>
        </div>
      )}

      {showNew && (
        <div className="modal-backdrop" onClick={() => setShowNew(false)}>
          <form className="modal panel" onClick={(event) => event.stopPropagation()} onSubmit={createWorld}>
            <header className="panel-head">
              <div>
                <p className="eyebrow">New world</p>
                <h2>Name the place</h2>
              </div>
              <button type="button" className="icon-btn" aria-label="Close" onClick={() => setShowNew(false)}>
                <XIcon />
              </button>
            </header>
            <label className="field">
              <span>Title</span>
              <input
                value={newWorld.title}
                onChange={(event) => setNewWorld({ ...newWorld, title: event.target.value })}
                placeholder="The Glass Coast"
                required
                autoFocus
              />
            </label>
            <label className="field">
              <span>Genre</span>
              <input
                value={newWorld.genre}
                onChange={(event) => setNewWorld({ ...newWorld, genre: event.target.value })}
                placeholder="Coastal science fantasy"
              />
            </label>
            <label className="field">
              <span>Logline</span>
              <textarea
                rows={3}
                value={newWorld.logline}
                onChange={(event) => setNewWorld({ ...newWorld, logline: event.target.value })}
                placeholder="One sentence the whole world has to earn."
              />
            </label>
            <label className="field">
              <span>Lane</span>
              <select
                value={newWorld.lane}
                onChange={(event) => setNewWorld({ ...newWorld, lane: event.target.value as Lane })}
              >
                <option value="sfw">Safe for work</option>
                <option value="nsfw" disabled={me.lane !== 'nsfw'}>
                  Adult 21+ {me.lane !== 'nsfw' ? '(switch lane first)' : ''}
                </option>
              </select>
            </label>
            <div className="row">
              <button className="btn primary" type="submit" disabled={!newWorld.title.trim()}>
                Create world
              </button>
              <button className="btn ghost" type="button" onClick={() => setShowNew(false)}>
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
