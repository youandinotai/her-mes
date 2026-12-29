import { useState } from 'react';
import type { FormEvent, ReactElement } from 'react';
import { api, ApiError } from '../api';
import type { AuditVerifyResult, Lane, Me, Provider } from '../types';
import {
  BrainIcon,
  CheckIcon,
  LockIcon,
  PlusIcon,
  RefreshIcon,
  ServerIcon,
  SlidersIcon,
  SparkIcon,
  TrashIcon,
  XIcon,
} from './Icons';
import { MemorySettings } from './MemorySettings';
import { SafetySettings } from './SafetySettings';
import { LaneToggle } from './LaneToggle';
import { providerRouteLabel } from '../worldCreation';

export type SettingsView = 'providers' | 'llm' | 'tools' | 'memory' | 'gate';

type Props = {
  me: Me;
  providers: Provider[];
  view: SettingsView;
  onView: (view: SettingsView) => void;
  onRefresh: () => Promise<void>;
  onLane: (lane: Lane) => Promise<void>;
  onLogout: () => Promise<void>;
  onAdminLogin: () => void;
  onAdminLock: () => Promise<void>;
  notify: (message: string) => void;
};

type Draft = {
  label: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  kind: 'openai' | 'ollama';
  execution: Provider['execution'];
  allowedLanes: Lane[];
  reasoningEffort: string;
  verifiedLocal: boolean;
};

const SECTIONS: Array<{ id: SettingsView; title: string; sub: string; icon: ReactElement }> = [
  { id: 'providers', title: 'API & Providers', sub: 'Model endpoints and keys', icon: <ServerIcon size={20} /> },
  { id: 'llm', title: 'LLM Settings', sub: 'Vision judge and image endpoint', icon: <SlidersIcon size={20} /> },
  { id: 'tools', title: 'Tool Calling & MCP', sub: 'Agent tools and enforced rules', icon: <SparkIcon size={20} /> },
  { id: 'memory', title: 'Soul Memory', sub: 'Diary mode and main-agent diary', icon: <BrainIcon size={20} /> },
  { id: 'gate', title: 'Lane & 21+ Gate', sub: 'Lane switch, age check, audit', icon: <LockIcon size={20} /> },
];

const emptyDraft = (): Draft => ({
  label: '',
  baseUrl: '',
  model: '',
  apiKey: '',
  kind: 'openai',
  execution: 'hosted',
  allowedLanes: ['sfw'],
  reasoningEffort: '',
  verifiedLocal: false,
});

const providerPayload = (draft: Draft) => ({
  label: draft.label,
  baseUrl: draft.baseUrl,
  model: draft.model,
  apiKey: draft.apiKey,
  kind: draft.kind,
  execution: draft.execution,
  allowedLanes: draft.allowedLanes,
  reasoningEffort: draft.reasoningEffort,
});

function ProviderCapabilityFields({ draft, onChange, idPrefix }: { draft: Draft; onChange: (next: Draft) => void; idPrefix: string }) {
  const hosted = draft.execution === 'hosted';
  const toggleLane = (lane: Lane, checked: boolean) => {
    if (hosted || (lane === 'nsfw' && !draft.verifiedLocal)) return;
    onChange({
      ...draft,
      allowedLanes: checked
        ? [...new Set([...draft.allowedLanes, lane])]
        : draft.allowedLanes.filter((entry) => entry !== lane),
    });
  };
  return (
    <fieldset className="provider-capabilities">
      <legend>Execution and allowed lanes</legend>
      <label className="field">
        <span>Execution</span>
        <select
          value={draft.execution}
          onChange={(event) => {
            const execution = event.target.value as Provider['execution'];
            onChange({
              ...draft,
              execution,
              allowedLanes: execution === 'hosted' ? ['sfw'] : draft.allowedLanes,
              verifiedLocal: execution === 'local' ? draft.verifiedLocal : false,
            });
          }}
        >
          <option value="hosted">Hosted · SFW cloud only</option>
          <option value="local">Local · explicitly verified</option>
        </select>
      </label>
      {draft.execution === 'local' && (
        <label className="capability-check local-attestation" htmlFor={`${idPrefix}-verified-local`}>
          <input
            id={`${idPrefix}-verified-local`}
            type="checkbox"
            checked={draft.verifiedLocal}
            onChange={(event) => onChange({
              ...draft,
              verifiedLocal: event.target.checked,
              allowedLanes: event.target.checked ? draft.allowedLanes : draft.allowedLanes.filter((lane) => lane !== 'nsfw'),
            })}
          />
          <span>I explicitly verified this is my local service. A loopback URL alone is not proof.</span>
        </label>
      )}
      <div className="capability-lanes">
        <label className="capability-check">
          <input type="checkbox" checked={hosted || draft.allowedLanes.includes('sfw')} disabled={hosted} onChange={(event) => toggleLane('sfw', event.target.checked)} />
          <span>SFW</span>
        </label>
        <label className="capability-check">
          <input type="checkbox" checked={!hosted && draft.allowedLanes.includes('nsfw')} disabled={hosted || !draft.verifiedLocal} onChange={(event) => toggleLane('nsfw', event.target.checked)} />
          <span>NSFW · adult 21+ local only</span>
        </label>
      </div>
      <label className="field">
        <span>Reasoning effort (thinking models)</span>
        <select
          value={draft.reasoningEffort}
          onChange={(event) => onChange({ ...draft, reasoningEffort: event.target.value })}
        >
          <option value="">Server default</option>
          <option value="none">Off (none): fast replies and JSON judges</option>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </select>
      </label>
      <p className="capability-note">Hosted providers are always SFW-only. NSFW also requires a literal loopback URL and a non-cloud model; invalid routes fail closed on the server. A thinking model that spends its reply budget on hidden reasoning (for example a local LM Studio model) needs Off (none) to answer in the chat and in the image judge.</p>
    </fieldset>
  );
}

export function SettingsPanel({ me, providers, view, onView, onRefresh, onLane, onLogout, onAdminLogin, onAdminLock, notify }: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [showNew, setShowNew] = useState(false);
  const [newDraft, setNewDraft] = useState<Draft>(emptyDraft);
  const [working, setWorking] = useState<string | null>(null);
  const [tested, setTested] = useState<Record<string, string>>({});
  const [audit, setAudit] = useState<AuditVerifyResult | null>(null);
  const [auditBusy, setAuditBusy] = useState(false);

  const fail = (error: unknown) =>
    notify(error instanceof ApiError ? error.message : 'That setting did not save.');

  const startEdit = (provider: Provider) => {
    setEditingId(provider.id);
    setDraft({
      label: provider.label,
      baseUrl: provider.baseUrl,
      model: provider.model,
      apiKey: '',
      kind: provider.kind,
      execution: provider.execution,
      allowedLanes: [...provider.allowedLanes],
      reasoningEffort: provider.reasoningEffort || '',
      verifiedLocal: provider.execution === 'local',
    });
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!editingId) return;
    setWorking(editingId);
    try {
      await api.patchProvider(editingId, providerPayload(draft));
      await onRefresh();
      setEditingId(null);
      notify('Provider saved.');
    } catch (error) {
      fail(error);
    } finally {
      setWorking(null);
    }
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setWorking('new');
    try {
      await api.addProvider(providerPayload(newDraft));
      await onRefresh();
      setNewDraft(emptyDraft());
      setShowNew(false);
      notify('Provider added. Set it active to use it.');
    } catch (error) {
      fail(error);
    } finally {
      setWorking(null);
    }
  };

  const activate = async (provider: Provider, lane: Lane = 'sfw') => {
    setWorking(provider.id);
    try {
      await api.activateProvider(provider.id, lane);
      await onRefresh();
      notify(lane === 'nsfw' ? `${provider.label} is now the adult local model.` : `${provider.label} is now the active model.`);
    } catch (error) {
      fail(error);
    } finally {
      setWorking(null);
    }
  };

  const test = async (provider: Provider) => {
    setWorking(provider.id);
    try {
      const result = await api.testProvider(provider.id);
      const summary = result.models.length
        ? `Reachable. ${result.models.length} models, for example ${result.models.slice(0, 3).join(', ')}.`
        : 'Reachable, but the endpoint listed no models.';
      setTested((prev) => ({ ...prev, [provider.id]: summary }));
      notify('Endpoint reachable.');
    } catch (error) {
      setTested((prev) => ({
        ...prev,
        [provider.id]: error instanceof ApiError ? error.message : 'The test failed.',
      }));
    } finally {
      setWorking(null);
    }
  };

  const remove = async (provider: Provider) => {
    if (!window.confirm(`Delete provider "${provider.label}"?`)) return;
    try {
      await api.deleteProvider(provider.id);
      await onRefresh();
      notify('Provider deleted.');
    } catch (error) {
      fail(error);
    }
  };

  const verifyAudit = async () => {
    setAuditBusy(true);
    try {
      setAudit(await api.verifyAudit());
    } catch (error) {
      notify(error instanceof ApiError ? error.message : 'The audit check failed.');
    } finally {
      setAuditBusy(false);
    }
  };

  const laneCard = (
    <section className="panel book-panel">
      <header className="panel-head">
        <div>
          <p className="eyebrow">Lane and age</p>
          <h2>
            <LockIcon size={16} /> 21+ gate
          </h2>
        </div>
      </header>
      <p className="settings-copy">
        Age check passed at {me.age}. The adult lane shows adult worlds and allows 21+ characters. The
        safe lane hides adult worlds completely.
      </p>
      <LaneToggle lane={me.lane} onLane={onLane} large />
      <div className="admin-status-row">
        <div>
          <strong>Status bar</strong>
          <span>{me.admin ? 'Admin only · unlocked for this session' : 'Admin only · paid members never see it'}</span>
        </div>
        {me.admin ? (
          <button className="btn ghost small" type="button" onClick={() => void onAdminLock()}>
            Lock admin
          </button>
        ) : (
          <button className="btn primary small" type="button" onClick={onAdminLogin}>
            <LockIcon size={14} /> Admin login
          </button>
        )}
      </div>
      <button className="btn danger-ghost" type="button" onClick={() => void onLogout()}>
        Clear age check and sign out
      </button>
    </section>
  );

  const hardRulesCard = (
    <section className="panel book-panel">
      <header className="panel-head">
        <div>
          <p className="eyebrow">Hard rules</p>
          <h2>What the server enforces</h2>
        </div>
      </header>
      <ul className="rules">
        <li>
          <CheckIcon size={14} /> Every write needs a session with a verified age of 21 or more.
        </li>
        <li>
          <CheckIcon size={14} /> Adult lane: characters must be 21 or older. Under-21 is refused.
        </li>
        <li>
          <CheckIcon size={14} /> Adult lane blocks known minor phrasings in lore, prompts and tool calls.
        </li>
        <li>
          <CheckIcon size={14} /> Provider keys are stored server-side and returned masked only.
        </li>
        <li>
          <CheckIcon size={14} /> Adult media is served only when the asset lane and the stored clearance lane agree.
        </li>
        <li>
          <CheckIcon size={14} /> Studio records stay in <code>app/data</code>. Clean-lane prompts use your configured provider; adult traffic is loopback-only.
        </li>
      </ul>
    </section>
  );

  const toolsCard = (
    <section className="panel book-panel">
      <header className="panel-head">
        <div>
          <p className="eyebrow">Tools</p>
          <h2>
            <SparkIcon size={15} /> What the agent can do
          </h2>
        </div>
      </header>
      <ul className="tools-list">
        <li><code>create_lore_entry</code><span>places, factions, items, events</span></li>
        <li><code>create_character</code><span>cast with enforced ages</span></li>
        <li><code>create_quest</code><span>acts, objectives, steps</span></li>
        <li><code>create_scene_object</code><span>live 3D scene nodes</span></li>
        <li><code>update_scene_object</code><span>colour, scale, position</span></li>
        <li><code>search_world</code><span>read the current world</span></li>
        <li><code>update_world</code><span>title, genre, logline</span></li>
        <li><code>write_design_doc</code><span>full design brief</span></li>
      </ul>
      <p className="settings-fine">
        Any tool call is executed on the server against this world, then the reply and the new state come
        back together. Nothing is described without being written.
      </p>
    </section>
  );

  const auditCard = (
    <section className="panel book-panel">
      <header className="panel-head">
        <div>
          <p className="eyebrow">Compliance ledger</p>
          <h2>Audit chain</h2>
        </div>
      </header>
      <p className="settings-copy">
        Every stored asset writes one hash-chained entry to <code>audit.jsonl</code>. The check re-walks the
        chain and names the first broken entry. It never edits the file.
      </p>
      <button className="btn ghost small" type="button" onClick={() => void verifyAudit()} disabled={auditBusy}>
        {auditBusy ? 'Checking…' : 'Verify audit chain'}
      </button>
      {audit && (
        <p className={audit.ok ? 'test-line' : 'test-line local-judge-warn'}>
          {audit.ok
            ? `Chain valid · ${audit.entries} entries · last ${audit.lastHash ? audit.lastHash.slice(0, 12) : 'none'}`
            : `Chain broken at entry ${audit.brokenAt} · ${audit.reason || 'hash mismatch'}`}
        </p>
      )}
    </section>
  );

  const providersCard = (
    <section className="panel book-panel">
      <header className="panel-head">
        <div>
          <p className="eyebrow">Model providers</p>
          <h2>{providers.length} configured</h2>
        </div>
      </header>

      {showNew && (
        <form className="inline-form" onSubmit={create}>
          <div className="row">
            <label className="field grow">
              <span>Name</span>
              <input
                value={newDraft.label}
                onChange={(event) => setNewDraft({ ...newDraft, label: event.target.value })}
                placeholder="My gateway"
                required
              />
            </label>
            <label className="field">
              <span>Kind</span>
              <select
                value={newDraft.kind}
                onChange={(event) => setNewDraft({ ...newDraft, kind: event.target.value as 'openai' | 'ollama' })}
              >
                <option value="openai">OpenAI-compatible</option>
                <option value="ollama">Ollama</option>
              </select>
            </label>
          </div>
          <label className="field">
            <span>Base URL</span>
            <input
              value={newDraft.baseUrl}
              onChange={(event) => setNewDraft({ ...newDraft, baseUrl: event.target.value })}
              placeholder="http://127.0.0.1:11434/v1"
              required
            />
          </label>
          <div className="row">
            <label className="field grow">
              <span>Model</span>
              <input
                value={newDraft.model}
                onChange={(event) => setNewDraft({ ...newDraft, model: event.target.value })}
                placeholder="llama3.1"
              />
            </label>
            <label className="field grow">
              <span>API key (optional)</span>
              <input
                type="password"
                value={newDraft.apiKey}
                onChange={(event) => setNewDraft({ ...newDraft, apiKey: event.target.value })}
                placeholder="sk-…"
              />
            </label>
          </div>
          <ProviderCapabilityFields draft={newDraft} onChange={setNewDraft} idPrefix="new-provider" />
          <button className="btn primary" type="submit" disabled={working === 'new'}>Add provider</button>
        </form>
      )}

      <div className="provider-list">
        {providers.map((provider) => (
          <article className={`provider ${provider.active ? 'active' : ''}`} key={provider.id}>
            <div className="provider-head">
              <span className={`radio ${provider.active ? 'on' : ''}`} aria-hidden="true" />
              <div className="provider-name">
                <strong>{provider.label}</strong>
                <span>
                  {provider.baseUrl || 'no base URL'} · {provider.model || 'no model'} ·{' '}
                  {provider.hasKey ? 'key set' : 'no key'}
                </span>
              </div>
              <span className={`route-badge ${provider.execution}`}>{providerRouteLabel(provider)}</span>
              <div className="provider-actions">
                {provider.active ? (
                  <span className="chip on">
                    <CheckIcon size={12} /> Active
                  </span>
                ) : (
                  <button
                    className="btn ghost small"
                    type="button"
                    onClick={() => activate(provider)}
                    disabled={working === provider.id || !provider.allowedLanes.includes('sfw')}
                  >
                    Use
                  </button>
                )}
                {provider.activeAdult ? (
                  <span className="chip on">
                    <CheckIcon size={12} /> Adult local
                  </span>
                ) : (
                  <button
                    className="btn ghost small"
                    type="button"
                    onClick={() => activate(provider, 'nsfw')}
                    disabled={working === provider.id || provider.execution !== 'local' || !provider.allowedLanes.includes('nsfw')}
                  >
                    Use for adult 21+
                  </button>
                )}
                <button
                  className="btn ghost small"
                  type="button"
                  onClick={() => (editingId === provider.id ? setEditingId(null) : startEdit(provider))}
                >
                  {editingId === provider.id ? <XIcon size={14} /> : 'Configure'}
                </button>
              </div>
            </div>

            {editingId === provider.id && (
              <form className="inline-form provider-form" onSubmit={save}>
                <div className="row">
                  <label className="field grow">
                    <span>Name</span>
                    <input
                      value={draft.label}
                      onChange={(event) => setDraft({ ...draft, label: event.target.value })}
                      required
                    />
                  </label>
                  <label className="field">
                    <span>Kind</span>
                    <select
                      value={draft.kind}
                      onChange={(event) => setDraft({ ...draft, kind: event.target.value as 'openai' | 'ollama' })}
                    >
                      <option value="openai">OpenAI-compatible</option>
                      <option value="ollama">Ollama</option>
                    </select>
                  </label>
                </div>
                <label className="field">
                  <span>Base URL</span>
                  <input
                    value={draft.baseUrl}
                    onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })}
                    placeholder="https://api.openai.com/v1"
                    required
                  />
                </label>
                <div className="row">
                  <label className="field grow">
                    <span>Model</span>
                    <input
                      value={draft.model}
                      onChange={(event) => setDraft({ ...draft, model: event.target.value })}
                      placeholder="model name"
                    />
                  </label>
                  <label className="field grow">
                    <span>API key {provider.hasKey ? '(leave blank to keep)' : '(optional)'}</span>
                    <input
                      type="password"
                      value={draft.apiKey}
                      onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })}
                      placeholder={provider.hasKey ? '••••••••' : 'sk-…'}
                    />
                  </label>
                </div>
                <ProviderCapabilityFields draft={draft} onChange={setDraft} idPrefix={`provider-${provider.id}`} />
                <div className="row">
                  <button className="btn primary small" type="submit" disabled={working === provider.id}>
                    Save
                  </button>
                  <button
                    className="btn ghost small"
                    type="button"
                    onClick={() => test(provider)}
                    disabled={working === provider.id}
                  >
                    Test endpoint
                  </button>
                  <button className="btn danger-ghost small" type="button" onClick={() => remove(provider)}>
                    <TrashIcon /> Delete
                  </button>
                </div>
              </form>
            )}

            {tested[provider.id] && <p className="test-line">{tested[provider.id]}</p>}
          </article>
        ))}
      </div>
    </section>
  );

  return (
    <div className="page-scroll settings-page">
      <section className="panel game-head">
        <div>
          <p className="eyebrow">Settings</p>
          <h1>Application Settings</h1>
          <p className="world-logline">
            A place where the app adapts to you. Configure providers, the local vision judge, agent tools,
            the soul memory diary and the 21+ lane gate. Keys stay on this server and never reach the browser.
          </p>
        </div>
        {view === 'providers' && (
          <div className="game-head-actions">
            <button className="btn ghost" type="button" onClick={() => void onRefresh()}>
              <RefreshIcon /> Refresh
            </button>
            <button className="btn primary" type="button" onClick={() => setShowNew((open) => !open)}>
              <PlusIcon /> Add endpoint
            </button>
          </div>
        )}
      </section>

      <div className="settings-mobile-menu">
        <label className="field">
          <span>Settings section</span>
          <select value={view} onChange={(event) => onView(event.target.value as SettingsView)}>
            {SECTIONS.map((section) => (
              <option key={section.id} value={section.id}>
                {section.title} — {section.sub}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="settings-shell">
        <nav className="settings-menu" role="tablist" aria-label="Settings sections">
          {SECTIONS.map((section) => (
            <button
              key={section.id}
              type="button"
              role="tab"
              aria-selected={view === section.id}
              className={`settings-menu-item ${view === section.id ? 'on' : ''}`}
              onClick={() => onView(section.id)}
            >
              <span className="settings-menu-icon">{section.icon}</span>
              <span className="settings-menu-text">
                <strong>{section.title}</strong>
                <small>{section.sub}</small>
              </span>
            </button>
          ))}
        </nav>

        <div className="settings-content">
          {view === 'providers' && (
            <div className="settings-grid">
              {providersCard}
              <div className="settings-side">{laneCard}</div>
            </div>
          )}
          {view === 'llm' && (
            <div className="settings-grid">
              <SafetySettings notify={notify} />
              <div className="settings-side">{hardRulesCard}</div>
            </div>
          )}
          {view === 'tools' && (
            <div className="settings-grid">
              {toolsCard}
              <div className="settings-side">{hardRulesCard}</div>
            </div>
          )}
          {view === 'memory' && (
            <div className="settings-grid">
              <MemorySettings notify={notify} />
              <div className="settings-side">{hardRulesCard}</div>
            </div>
          )}
          {view === 'gate' && (
            <div className="settings-grid">
              {laneCard}
              <div className="settings-side">
                {auditCard}
                {hardRulesCard}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
