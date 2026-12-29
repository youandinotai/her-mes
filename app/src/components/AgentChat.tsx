import { useEffect, useRef, useState } from 'react';
import type { Character, ChatMessage, Lane } from '../types';
import type { ChatHerLook } from '../herStyle';
import { chatSceneFallback, chatSceneGif } from '../cardArt';
import { CardArt } from './CardArt';
import { Markdown } from './Markdown';
import { CheckIcon, ContextIcon, SendIcon, SlidersIcon, SparkIcon, StopIcon, XIcon } from './Icons';

type Props = {
  worldTitle: string;
  lane: Lane;
  messages: ChatMessage[];
  busy: boolean;
  admin: boolean;
  statusCharacter: Character | null;
  provider: { label: string; model: string } | null;
  her: ChatHerLook;
  onDressHer: () => void;
  onSend: (text: string) => void;
  onStop: () => void;
  onSettings: () => void;
  activeContext: string;
  onOpenContext: () => void;
};

/**
 * Her animated chat portrait. Plays her outfit GIF when she is dressed; if that
 * file is not installed, it steps back to her preset GIF, then the still, then
 * the animated tone tile. The chain always keeps a portrait of her on screen.
 */
function HerPortrait({ her }: { her: ChatHerLook }) {
  const chain = (her.dressed
    ? [her.outfitGif, her.outfitStill, her.presetGif, her.presetStill]
    : [her.presetGif, her.presetStill]
  ).filter((src): src is string => Boolean(src));
  const chainKey = chain.join('|');
  // Keep the failed step tied to its own chain, so a new outfit or preset starts at the GIF at once.
  const [state, setState] = useState({ key: chainKey, step: 0 });
  const step = state.key === chainKey ? state.step : 0;
  const advance = () =>
    setState({ key: chainKey, step: Math.min(step + 1, chain.length) });

  const src = chain[step] ?? null;
  if (!src) {
    return <CardArt src={null} tone={her.tone} label={her.name} className="chat-her-art" alt="" />;
  }
  return (
    <img
      key={src}
      className="card-art-img chat-her-img"
      src={src}
      alt={`Live portrait of ${her.name}${her.dressed ? ` wearing ${her.outfit}` : `, ${her.presetName} preset`}`}
      loading="eager"
      decoding="async"
      draggable={false}
      onError={advance}
    />
  );
}

function ChatScene({ lane, worldTitle }: { lane: Lane; worldTitle: string }) {
  const primary = chatSceneGif(lane, worldTitle);
  const fallback = chatSceneFallback(lane);
  const [src, setSrc] = useState(primary);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setSrc(primary);
    setBroken(false);
  }, [primary]);

  if (broken) return null;
  return (
    <div className="chat-scene" aria-hidden="true">
      <img
        key={src}
        src={src}
        alt=""
        draggable={false}
        onError={() => {
          if (src !== fallback) setSrc(fallback);
          else setBroken(true);
        }}
      />
    </div>
  );
}

export function AgentChat({
  worldTitle,
  lane,
  messages,
  busy,
  admin,
  statusCharacter,
  provider,
  her,
  onDressHer,
  onSend,
  onStop,
  onSettings,
  activeContext,
  onOpenContext,
}: Props) {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const suggestions =
    lane === 'nsfw'
      ? [
          'Read the studio state, add a 34-year-old night-desk rival, place the room in the 3D scene, then show me the World tab.',
          'Check the studio, update Miranda’s scene status from the last beat, then open her Status card.',
          'Review the cast, open the Node tab, and tell me what studio work is still running.',
        ]
      : [
          'Add a rival salvage crew with a hidden debt, and place their cutter in the 3D scene.',
          'Turn the ninth lantern into a three-step quest with a real cost at each step.',
          'Write the Act I design brief from what we have.',
        ];

  useEffect(() => {
    const node = listRef.current;
    if (node) node.scrollTop = messages.length > 0 || busy ? node.scrollHeight : 0;
  }, [messages, busy]);

  useEffect(() => {
    const node = inputRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, 168)}px`;
  }, [draft]);

  const send = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    onSend(trimmed);
    setDraft('');
  };

  const statusRows: Array<[string, string]> = [];
  const status = admin ? statusCharacter?.status : undefined;
  if (status) {
    if (status.vibe) statusRows.push(['Vibe', status.vibe]);
    if (status.innerThought) statusRows.push(['Inner thought', status.innerThought]);
    if (status.distance) statusRows.push(['Distance', status.distance]);
    if (status.subtext) statusRows.push(['Subtext', status.subtext]);
    if (typeof status.pulse === 'number') statusRows.push(['Pulse', `${status.pulse} bpm`]);
    if (typeof status.breathing === 'number') statusRows.push(['Breathing', `${status.breathing}/min`]);
    if (typeof status.favorability === 'number') {
      statusRows.push([
        'Favorability',
        `${status.favorability > 0 ? '+' : ''}${status.favorability}%${status.favorabilityReason ? ` · ${status.favorabilityReason}` : ''}`,
      ]);
    }
    if (status.balance) {
      const amount = typeof status.balance.amount === 'number' ? status.balance.amount.toLocaleString() : '';
      const currency = status.balance.currency || '';
      const note = status.balance.note || '';
      statusRows.push(['Balance', [amount, currency, note].filter(Boolean).join(' · ')]);
    }
    if (status.relationship) statusRows.push(['Relationship', status.relationship]);
    if (status.items?.length) statusRows.push(['Items', status.items.join(' · ')]);
    if (status.rumor) statusRows.push(['Rumor', status.rumor]);
    if (status.memo) statusRows.push(['Memo · admin', status.memo]);
  }

  return (
    <section className="panel chat-panel has-scene has-her">
      <ChatScene lane={lane} worldTitle={worldTitle} />
      <header className="panel-head">
        <div className="chat-title">
          <span className={`agent-live-status ${busy ? 'busy' : 'ready'}`} role="status">
            <i aria-hidden="true" />
            {busy ? 'Orchestrator · working' : 'Orchestrator · ready'}
          </span>
          <div>
            <p className="eyebrow">Director of operations</p>
            <h2>Her-Me&rsquo;s</h2>
          </div>
        </div>
        <button
          type="button"
          className={`model-chip ${provider ? 'live' : 'off'}`}
          onClick={onSettings}
          title={provider ? `${provider.label} · ${provider.model || 'no model'} — model settings` : 'Model settings'}
        >
          <span className="dot" />
          <span className="model-chip-label">{provider ? provider.label : 'No model — connect one'}</span>
          <SlidersIcon size={14} />
        </button>
      </header>

      <div className="chat-body">
        <aside className="chat-her" aria-label={`${her.name}, live portrait`}>
          <div className="chat-her-frame">
            <HerPortrait her={her} />
            <span className="chat-her-live">
              <i aria-hidden="true" /> LIVE
            </span>
          </div>
          <div className="chat-her-meta">
            <p className="chat-her-name">{her.name}</p>
            <p className="chat-her-status" title="Online">
              <i aria-hidden="true" /> {her.presetName}
            </p>
            <p className="chat-her-outfit" title={her.items.join(', ')}>
              {her.dressed ? `Wearing: ${her.outfit}` : 'Preset look'}
            </p>
            <button type="button" className="chat-her-dress" onClick={onDressHer}>
              {her.dressed ? 'Change outfit' : 'Dress her'}
            </button>
          </div>
        </aside>

        <div className="chat-main">
          <div className="chat-disclaimer" role="note">
            <strong>AI-generated fiction</strong>
            <p>
              All content is AI-generated and fictional. Any resemblance to real people, events, or places is
              coincidental.
            </p>
            <span>
              Private conversation · 21+ verified
              {lane === 'nsfw' ? ' · Consensual adult fantasy' : ''}
            </span>
          </div>
          {admin && statusCharacter && statusRows.length > 0 && (
            <details className="scene-status-card" open>
              <summary>
                <span>Status · {statusCharacter.name}</span>
                <em>Admin only</em>
              </summary>
              <div className="scene-status-grid">
                {statusRows.map(([label, value]) => (
                  <div className="scene-status-row" key={label}>
                    <span>{label}</span>
                    <strong>{value}</strong>
                  </div>
                ))}
              </div>
            </details>
          )}
          <div className="chat-list" ref={listRef}>
            {messages.length === 0 && (
              <div className="chat-empty">
                <p className="eyebrow">
                  <SparkIcon size={13} /> Open world — {worldTitle}
                </p>
                <h3>Build the world. She is already in it.</h3>
                <p className="chat-empty-copy">
                  Ask for a faction, a character, a quest step or a 3D scene in {worldTitle}. The studio agent
                  updates the world, reports each tool action, and leaves the finished work available for review.
                </p>
              </div>
            )}

            {messages.map((message) => (
              <article
                key={message.id}
                className={`msg ${message.role}${message.error ? ' error' : ''}`}
              >
                {message.role === 'assistant' && <p className="msg-who">Her-Me&rsquo;s</p>}
                {message.trace && message.trace.length > 0 && (
                  <ol className="trace" aria-label="Tool calls">
                    {message.trace.map((step, index) => (
                      <li key={`${message.id}-${index}`} className={step.ok ? 'ok' : 'bad'}>
                        <span className="trace-state">
                          {step.ok ? <CheckIcon size={12} /> : <XIcon size={12} />}
                        </span>
                        <span className="trace-tool">{step.tool.replace(/_/g, ' ')}</span>
                        <span className="trace-summary">{step.summary}</span>
                      </li>
                    ))}
                  </ol>
                )}
                {message.role === 'user' && message.context ? (
                  <details className="msg-context">
                    <summary>Context · {message.context.length.toLocaleString('en-US')} characters</summary>
                    <pre>{message.context}</pre>
                  </details>
                ) : null}
                {message.role === 'assistant' ? <Markdown text={message.content} /> : <p>{message.content}</p>}
              </article>
            ))}

            {busy && (
              <div className="msg assistant working" aria-live="polite">
                <p className="msg-who">Her-Me&rsquo;s</p>
                <span className="working-line">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="working-label">
                  {provider ? `Running ${provider.model} against the studio tools` : 'Waiting for a model'}
                </span>
              </div>
            )}
          </div>

          {!busy && (
            <div className="chat-quick" role="group" aria-label="Quick replies">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="quick-reply"
                  onClick={() => send(suggestion)}
                  title={suggestion}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          )}

          {activeContext ? (
            <div className="context-on" role="status">
              <ContextIcon size={13} />
              <span>Context on · {activeContext.length.toLocaleString('en-US')} characters</span>
              <button type="button" className="link-btn" onClick={onOpenContext}>
                Open context widget
              </button>
            </div>
          ) : null}

          <div className="composer">
            <textarea
              ref={inputRef}
              value={draft}
              rows={1}
              placeholder="Tell Her-Me’s what to build…"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  send(draft);
                }
              }}
            />
            {busy ? (
              <button type="button" className="btn stop" onClick={onStop} aria-label="Stop the run">
                <StopIcon />
              </button>
            ) : (
              <button
                type="button"
                className="btn primary send"
                onClick={() => send(draft)}
                disabled={!draft.trim()}
                aria-label="Send"
              >
                <SendIcon />
              </button>
            )}
          </div>
          <p className="composer-hint">
            Enter sends · Shift + Enter adds a line · her GIF follows the outfit you pick
          </p>
        </div>
      </div>
    </section>
  );
}
