import React from 'react';

function inline(text: string, keyPrefix: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={`${keyPrefix}-b-${i}`}>{part.slice(2, -2)}</strong>;
    }
    return <React.Fragment key={`${keyPrefix}-t-${i}`}>{part}</React.Fragment>;
  });
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: React.ReactNode[] = [];
  let list: string[] = [];
  let ordered = false;
  let code: string[] | null = null;

  const flushList = () => {
    if (!list.length) return;
    const items = list.map((item, i) => <li key={`li-${out.length}-${i}`}>{inline(item, `li-${out.length}-${i}`)}</li>);
    out.push(ordered ? <ol key={`ol-${out.length}`}>{items}</ol> : <ul key={`ul-${out.length}`}>{items}</ul>);
    list = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim().startsWith('```')) {
      if (code) {
        out.push(
          <pre key={`pre-${i}`}>
            <code>{code.join('\n')}</code>
          </pre>,
        );
        code = null;
      } else {
        flushList();
        code = [];
      }
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      flushList();
      const level = heading[1].length;
      const content = inline(heading[2], `h-${i}`);
      if (level === 1) out.push(<h2 key={`h-${i}`}>{content}</h2>);
      else if (level === 2) out.push(<h3 key={`h-${i}`}>{content}</h3>);
      else out.push(<h4 key={`h-${i}`}>{content}</h4>);
      continue;
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      if (ordered) flushList();
      ordered = false;
      list.push(bullet[1]);
      continue;
    }
    const numbered = /^\s*\d+\.\s+(.*)$/.exec(line);
    if (numbered) {
      if (!ordered) flushList();
      ordered = true;
      list.push(numbered[1]);
      continue;
    }
    flushList();
    if (!line.trim()) continue;
    out.push(<p key={`p-${i}`}>{inline(line, `p-${i}`)}</p>);
  }
  flushList();
  if (code) {
    out.push(
      <pre key="pre-open">
        <code>{code.join('\n')}</code>
      </pre>,
    );
  }
  return <div className="markdown">{out}</div>;
}
