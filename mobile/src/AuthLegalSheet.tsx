import { useEffect, useState } from 'react';
import license from '../../LICENSE?raw';
import { MobileSheet } from './MobileSheet';

const documents = {
  privacy: { title: '隐私政策', path: '/privacy.html' },
  terms: { title: '使用条款', path: '/terms.html' },
  beta: { title: '公测说明', path: '/beta.html' },
  license: { title: '开源许可', path: null },
} as const;

const [licenseHeading, ...licenseParagraphs] = license.trim().split(/\r?\n\s*\r?\n/);

export type LegalDocument = keyof typeof documents;

export function DocumentSkeleton(){return <div role="status" aria-label="正在加载文档" className="document-loading">{Array.from({length:15},(_,i)=><i key={i}/>)}</div>}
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

  useEffect(() => {
    if (path === null) return;
    const controller = new AbortController();
    async function readDocument(url: string) {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error('Could not load legal document');
      const html = new DOMParser().parseFromString(await response.text(), 'text/html');
      const sections = Array.from(html.querySelectorAll('main > h2, main > p, main > a'));
      if (!sections.length) throw new Error('Empty legal document');
      if (!controller.signal.aborted) setContent(sections);
    }
    void readDocument(path).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [path]);

  return (
    <MobileSheet title={title} subtitle={null} kind="auth-legal" swipeToClose onDismiss={onDismiss}>
      <article className="auth-legal-document" data-ready={(!path || Boolean(content)) || undefined}>
        {path === null ? (
          <>
            <h3>{licenseHeading}</h3>
            {licenseParagraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
          </>
        ) : failed ? (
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
                {Array.from(section.tagName === 'A' ? [section] : section.childNodes, (node, part) => {
                  if (node instanceof HTMLAnchorElement) {
                    const href = node.getAttribute('href') ?? '';
                    if (href.startsWith('mailto:') || [
                      '/privacy', '/privacy.html', '/beta', '/beta.html',
                      'https://github.com/JouCristian/Local-Workbench',
                    ].includes(href)) {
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
          <DocumentSkeleton/>
        )}
      </article>
    </MobileSheet>
  );
}
