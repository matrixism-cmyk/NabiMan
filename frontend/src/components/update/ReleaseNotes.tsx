import React from 'react';

/**
 * Release notes (a CHANGELOG.md section) as plain React elements: headings,
 * bullet lists, paragraphs, **bold**, `code` and links. The text comes from a
 * signed release, but it is still only ever rendered as text: no HTML in it
 * is interpreted, and a link is followed only when it is https.
 */

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

function inline(text: string): React.ReactNode[] {
  return text.split(INLINE).filter(Boolean).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return <code key={i}>{part.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      // A path inside the repository (docs/…) is shown as its label; only https goes anywhere.
      return /^https:\/\//i.test(link[2])
        ? <a key={i} href={link[2]} target="_blank" rel="noreferrer noopener">{link[1]}</a>
        : <span key={i}>{link[1]}</span>;
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

interface Item { depth: number; text: string }
type Block = { kind: 'heading'; text: string } | { kind: 'list'; items: Item[] } | { kind: 'paragraph'; text: string };

export function parseNotes(source: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    const last = blocks[blocks.length - 1];
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const bullet = /^(\s*)[-*]\s+(.*)$/.exec(line);
    if (!line.trim()) {
      // A blank line ends a paragraph (the next text starts a new one).
      if (last?.kind === 'paragraph') blocks.push({ kind: 'paragraph', text: '' });
    } else if (heading) {
      blocks.push({ kind: 'heading', text: heading[1] });
    } else if (bullet) {
      const item = { depth: bullet[1].length >= 2 ? 1 : 0, text: bullet[2] };
      if (last?.kind === 'list') last.items.push(item); else blocks.push({ kind: 'list', items: [item] });
    } else if (last?.kind === 'list' && /^\s+\S/.test(raw)) {
      // A wrapped line of the bullet above.
      last.items[last.items.length - 1].text += ` ${line.trim()}`;
    } else if (last?.kind === 'paragraph') {
      last.text = last.text ? `${last.text} ${line.trim()}` : line.trim();
    } else {
      blocks.push({ kind: 'paragraph', text: line.trim() });
    }
  }
  return blocks.filter((b) => b.kind !== 'paragraph' || b.text);
}

export default function ReleaseNotes({ source }: { source: string }) {
  return (
    <div className="update-notes">
      {parseNotes(source).map((block, i) => {
        if (block.kind === 'heading') return <h4 key={i}>{inline(block.text)}</h4>;
        if (block.kind === 'paragraph') return <p key={i}>{inline(block.text)}</p>;
        return (
          <ul key={i}>
            {block.items.map((item, j) => <li key={j} className={item.depth ? 'update-notes-sub' : undefined}>{inline(item.text)}</li>)}
          </ul>
        );
      })}
    </div>
  );
}
