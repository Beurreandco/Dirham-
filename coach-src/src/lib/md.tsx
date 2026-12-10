/**
 * A small Markdown renderer for Claude's answers. It builds elements, never HTML strings,
 * so nothing in an answer can become markup. Links are kept only when they are https.
 */

import type { ComponentChildren, VNode } from 'preact';

const INLINE = /(\*\*([^*\n]+?)\*\*|__([^_\n]+?)__|\*([^*\s][^*\n]*?)\*|`([^`\n]+?)`|\[([^\]\n]+?)\]\((https:\/\/[^\s)]+)\))/g;

function inline(text: string): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  let last = 0;
  INLINE.lastIndex = 0;
  for (let m = INLINE.exec(text); m; m = INLINE.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[2] != null || m[3] != null) out.push(<strong>{inline(m[2] ?? m[3])}</strong>);
    else if (m[4] != null) out.push(<em>{m[4]}</em>);
    else if (m[5] != null) out.push(<code>{m[5]}</code>);
    else if (m[6] != null) out.push(<a class="linkish" href={m[7]} target="_blank" rel="noopener noreferrer">{m[6]}</a>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const UL = /^(\s*)[-*•]\s+(.*)$/;
const OL = /^(\s*)\d+[.)]\s+(.*)$/;
const HEAD = /^(#{1,4})\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());

interface Item { text: string; children: Item[]; ordered: boolean; }

function renderList(items: Item[], ordered: boolean, key: number): VNode {
  const body = items.map((it, i) => (
    <li key={i}>{inline(it.text)}{it.children.length ? renderList(it.children, it.children[0].ordered, i) : null}</li>
  ));
  return ordered ? <ol key={key}>{body}</ol> : <ul key={key}>{body}</ul>;
}

export function Markdown({ text, class: cls }: { text: string; class?: string }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: VNode[] = [];
  let i = 0, key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    if (line.trim().startsWith('```')) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) body.push(lines[i++]);
      i++;
      out.push(<pre key={key++} class="md-pre"><code>{body.join('\n')}</code></pre>);
      continue;
    }

    const h = HEAD.exec(line);
    if (h) {
      const level = h[1].length;
      out.push(level <= 1 ? <h2 key={key++}>{inline(h[2])}</h2> : level === 2 ? <h3 key={key++}>{inline(h[2])}</h3> : <p key={key++}><strong>{inline(h[2])}</strong></p>);
      i++;
      continue;
    }

    if (RULE.test(line)) { out.push(<hr key={key++} />); i++; continue; }

    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push(
        <div key={key++} class="md-table">
          <table>
            <thead><tr>{head.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead>
            <tbody>{rows.map((r, j) => <tr key={j}>{head.map((_, k) => <td key={k}>{inline(r[k] ?? '')}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (line.trim().startsWith('>')) {
      const body: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) body.push(lines[i++].trim().replace(/^>\s?/, ''));
      out.push(<blockquote key={key++}>{body.map((b, j) => <span key={j}>{inline(b)}{j < body.length - 1 ? <br /> : null}</span>)}</blockquote>);
      continue;
    }

    if (UL.test(line) || OL.test(line)) {
      const root: Item[] = [];
      const firstOrdered = OL.test(line) && !UL.test(line);
      while (i < lines.length) {
        const l = lines[i];
        const u = UL.exec(l), o = u ? null : OL.exec(l);
        const m = u ?? o;
        if (!m) {
          // a wrapped line belongs to the item above it
          if (l.trim() && /^\s{2,}/.test(l) && root.length) {
            const lastTop = root[root.length - 1];
            const target = lastTop.children.length ? lastTop.children[lastTop.children.length - 1] : lastTop;
            target.text += ' ' + l.trim();
            i++;
            continue;
          }
          break;
        }
        const item: Item = { text: m[2], children: [], ordered: !u };
        if (m[1].length >= 2 && root.length) root[root.length - 1].children.push(item); else root.push(item);
        i++;
      }
      out.push(renderList(root, firstOrdered, key++));
      continue;
    }

    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !lines[i].trim().startsWith('```') && !HEAD.test(lines[i]) && !UL.test(lines[i]) && !OL.test(lines[i]) && !RULE.test(lines[i]) && !lines[i].trim().startsWith('>')) {
      para.push(lines[i++].trim());
    }
    if (!para.length) para.push(lines[i++].trim());
    out.push(<p key={key++}>{para.map((p, j) => <span key={j}>{inline(p)}{j < para.length - 1 ? <br /> : null}</span>)}</p>);
  }
  return <div class={cls ? `md ${cls}` : 'md'}>{out}</div>;
}
