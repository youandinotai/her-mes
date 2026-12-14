import { useEffect, useRef, useState } from 'react';
import type { ChatMessage, Lane } from '../types';
import type { Pet, PetMood } from '../pets';
import { Markdown } from './Markdown';
import { PetSprite } from './PetSprite';
import { CheckIcon, SendIcon, SlidersIcon, SparkIcon, StopIcon, XIcon } from './Icons';

type Props = {
  worldTitle: string;
  lane: Lane;
  messages: ChatMessage[];
  busy: boolean;
  provider: { label: string; model: string } | null;
  pet: Pet | null;
  petMood: PetMood;
  onSend: (text: string) => void;
  onStop: () => void;
  onSettings: () => void;
};

export function AgentChat({ worldTitle, lane, messages, busy, provider, pet, petMood, onSend, onStop, onSettings }: Props) {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const suggestions =
    lane === 'nsfw'
      ? [
          'Add a 34-year-old night-desk rival and the quiet room they meet in. Keep it suggestive, not explicit.',
          'Place a glass tower and a dead relay sculpture in the 3D scene, then aim the blockout at a night meeting.',
          'Write the Act I design brief from what we have.',
        ]
      : [
          'Add a rival salvage crew with a hidden debt, and place their cutter in the 3D scene.',
          'Turn the ninth lantern into a three-step quest with a real cost at each step.',
          'Write the Act I design brief from what we have.',
        ];

  useEffect(() => {
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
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

  return (
    <section className="panel chat-panel">
      <header className="panel-head">
        <div className="chat-title">
          {pet && (
            <span className={`chat-pet ${busy ? 'talking' : petMood}`} aria-hidden="true">
              <PetSprite pet={pet} state={busy ? 'talking' : petMood} size={44} />
            </span>
          )}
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

      <div className="chat-list" ref={listRef}>
        {messages.length === 0 && (
          <div className="chat-empty">
            <p className="eyebrow">
              <SparkIcon size={13} /> Open world — {worldTitle}
            </p>
            <h3>Build the world. She is already in it.</h3>
            <p className="chat-empty-copy">
              Ask for a faction, a character, a quest step or a 3D blockout in {worldTitle}. She makes the
              call, moves the files, and flirts while the render finishes.
            </p>
            <div className="suggestions">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="suggestion"
                  onClick={() => send(suggestion)}
                  disabled={busy}
                >
                  {suggestion}
                </button>
              ))}
            </div>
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
        Enter sends · Shift + Enter adds a line · every tool step is listed above the reply
      </p>
    </section>
  );
}
