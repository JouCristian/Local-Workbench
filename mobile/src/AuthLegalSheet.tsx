import { useEffect, useLayoutEffect, useState } from 'react';
import { MobileSheet } from './MobileSheet';

const documents = {
  privacy: { title: '隐私政策', path: '/privacy.html' },
  terms: { title: '使用条款', path: '/terms.html' },
} as const;

export type LegalDocument = keyof typeof documents;

export function AuthLegalSheet({
  documentType,
  onDismiss,
}: {
  documentType: LegalDocument;
  onDismiss: () => void;
}) {
  const { title, path } = documents[documentType];
  const [content, setContent] = useState<Element[]>();
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!root.hasAttribute('data-ios-standalone')) return;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) return;

    // The native Home Screen container can paint below the WebView's layout viewport.
    const previous = meta.content;
    const surface = getComputedStyle(root).getPropertyValue('--bg-surface').trim();
    meta.content = surface;
    return () => {
      if (meta.content === surface) meta.content = previous;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function readDocument() {
      const response = await fetch(path, { signal: controller.signal });
      if (!response.ok) throw new Error('Could not load legal document');
      const html = new DOMParser().parseFromString(await response.text(), 'text/html');
      const sections = Array.from(html.querySelectorAll('main > h2, main > p'));
      if (!sections.length) throw new Error('Empty legal document');
      if (!controller.signal.aborted) setContent(sections);
    }
    void readDocument().catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [path]);

  return (
    <MobileSheet title={title} subtitle={null} kind="auth-legal" swipeToClose onDismiss={onDismiss}>
      <article className="auth-legal-document" data-ready={Boolean(content) || undefined}>
        {failed ? (
          <p role="status">
            暂时无法读取文档。
            <a href={path} target="_blank" rel="noreferrer">
              在新窗口打开
            </a>
          </p>
        ) : content ? (
          content.map((section, index) =>
            section.tagName === 'H2' ? (
              <h3 key={index}>{section.textContent}</h3>
            ) : (
              <p key={index}>
                {Array.from(section.childNodes, (node, part) => {
                  if (node instanceof HTMLAnchorElement) {
                    const href = node.getAttribute('href') ?? '';
                    if (href.startsWith('mailto:') || ['/privacy', '/beta'].includes(href)) {
                      return (
                        <a key={part} href={href} target="_blank" rel="noreferrer">
                          {node.textContent}
                        </a>
                      );
                    }
                  }
                  return node.nodeType === Node.COMMENT_NODE ? null : node.textContent;
                })}
              </p>
            ),
          )
        ) : (
          <p role="status">正在读取文档…</p>
        )}
      </article>
    </MobileSheet>
  );
}
