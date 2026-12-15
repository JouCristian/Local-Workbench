import { unzipSync, strFromU8 } from 'fflate';

// Only read text-bearing parts. Never render document markup or fetch linked content.
export async function officeText(file: File) {
  const raw = new Uint8Array(await file.arrayBuffer());
  let remaining = 2_000_000,
    count = 0;
  const parts = unzipSync(raw, {
    filter: (entry) => {
      if (
        !/^(word\/document|ppt\/slides\/slide\d+|xl\/(sharedStrings|worksheets\/sheet\d+))\.xml$/.test(
          entry.name,
        )
      )
        return false;
      if (entry.originalSize > remaining || count >= 16 || !entry.originalSize) return false;
      count++;
      remaining -= entry.originalSize;
      return true;
    },
  });
  const strings: string[] = [];
  const lines: string[] = [];
  for (const path of Object.keys(parts).sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true }),
  )) {
    const xml = strFromU8(parts[path]);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) continue;
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const nodes = (node: Document | Element, name: string) =>
      Array.from(node.getElementsByTagNameNS('*', name));
    if (path.includes('sharedStrings')) {
      for (const si of nodes(doc, 'si')) strings.push(si.textContent ?? '');
      continue;
    }
    if (path.includes('worksheets')) {
      for (const row of nodes(doc, 'row').slice(0, 200))
        lines.push(
          nodes(row, 'c')
            .map((c) => {
              const value = nodes(c, 'v')[0]?.textContent ?? nodes(c, 't')[0]?.textContent ?? '';
              return c.getAttribute('t') === 's' ? (strings[Number(value)] ?? '') : value;
            })
            .join('  '),
        );
    } else {
      for (const p of nodes(doc, 'p').slice(0, 500))
        lines.push(
          nodes(p, 't')
            .map((t) => t.textContent)
            .join(''),
        );
    }
  }
  return lines.join('\n').trim().slice(0, 32000);
}
