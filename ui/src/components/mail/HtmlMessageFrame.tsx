import DOMPurify from 'dompurify';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { bridge } from '../../bridge.js';

interface Props {
  html: string;
  messageKey: string;
}

const REMOTE_PREF_KEY = 'mailhub.remoteContent';

function detectRemoteResources(sanitizedHtml: string): boolean {
  return /(?:src|poster|background)\s*=\s*["']?https?:\/\//i.test(sanitizedHtml) ||
    /url\(\s*["']?https?:\/\//i.test(sanitizedHtml);
}

function buildSrcDoc(sanitizedHtml: string, allowRemote: boolean): string {
  const csp = allowRemote
    ? "default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline' https: http:; font-src data: https: http:; media-src data: https: http:;"
    : "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; media-src data:;";

  const baseHead = `
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        background: #ffffff;
        color: #1d1f23;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", sans-serif;
        font-size: 14px;
        line-height: 1.6;
        word-wrap: break-word;
        overflow-wrap: break-word;
      }
      body { padding: 16px; }
      img { max-width: 100%; height: auto; }
      table { max-width: 100%; }
      pre { white-space: pre-wrap; word-break: break-word; }
      a { color: #2563eb; }
    </style>
  `;

  if (/<head[^>]*>/i.test(sanitizedHtml)) {
    return sanitizedHtml.replace(/<head([^>]*)>/i, `<head$1>${baseHead}`);
  }
  if (/<html[^>]*>/i.test(sanitizedHtml)) {
    return sanitizedHtml.replace(/<html([^>]*)>/i, `<html$1><head>${baseHead}<` + `/head>`);
  }
  return `<!doctype html><html><head>${baseHead}<` + `/head><body>${sanitizedHtml}<` + `/body><` + `/html>`;
}

export const HtmlMessageFrame: React.FC<Props> = ({ html, messageKey }) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [frameHeight, setFrameHeight] = useState(320);
  const [alwaysAllowRemote, setAlwaysAllowRemote] = useState<boolean>(() => {
    try {
      return localStorage.getItem(REMOTE_PREF_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [allowOnce, setAllowOnce] = useState(false);

  useEffect(() => {
    setAllowOnce(false);
    setFrameHeight(320);
  }, [messageKey]);

  const sanitizedHtml = useMemo(() => {
    return DOMPurify.sanitize(html, {
      WHOLE_DOCUMENT: true,
      ADD_TAGS: ['style'],
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'meta', 'base', 'link'],
      FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur'],
      ALLOW_DATA_ATTR: false,
      ALLOW_UNKNOWN_PROTOCOLS: false,
    });
  }, [html]);

  const hasRemoteContent = useMemo(() => detectRemoteResources(sanitizedHtml), [sanitizedHtml]);
  const allowRemote = alwaysAllowRemote || allowOnce;

  const srcDoc = useMemo(() => buildSrcDoc(sanitizedHtml, allowRemote), [sanitizedHtml, allowRemote]);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;

    let ro: ResizeObserver | null = null;

    const adjustLayout = () => {
      try {
        const doc = iframe.contentDocument;
        if (!doc || !doc.documentElement || !doc.body) return;

        // Reset zoom to measure true intrinsic width cleanly
        doc.documentElement.style.zoom = '';
        const clientW = iframe.clientWidth || doc.documentElement.clientWidth;
        const scrollW = Math.max(doc.documentElement.scrollWidth, doc.body.scrollWidth);
        if (clientW > 0 && scrollW > clientW + 4) {
          const scale = Math.max(0.5, clientW / scrollW);
          doc.documentElement.style.zoom = String(scale);
        }

        const measuredH = Math.max(
          doc.documentElement.scrollHeight,
          doc.body.scrollHeight,
          180
        );
        setFrameHeight(measuredH + 16);
      } catch {
        // Ignore cross-frame error if sandboxed
      }
    };

    const handleLoad = () => {
      adjustLayout();
      try {
        const doc = iframe.contentDocument;
        if (!doc) return;

        const imgs = Array.from(doc.querySelectorAll('img'));
        for (const img of imgs) {
          img.addEventListener('load', adjustLayout);
        }

        doc.addEventListener('click', (ev) => {
          const target = ev.target as HTMLElement | null;
          const anchor = target?.closest?.('a') as HTMLAnchorElement | null;
          if (!anchor) return;
          const href = anchor.getAttribute('href');
          if (!href) return;
          if (/^(https?:|mailto:)/i.test(href)) {
            ev.preventDefault();
            bridge.openLink(href).catch(() => {});
          }
        });

        if (typeof ResizeObserver !== 'undefined' && doc.body) {
          ro = new ResizeObserver(() => adjustLayout());
          ro.observe(doc.body);
        }
      } catch {
        // Ignore
      }
    };

    iframe.addEventListener('load', handleLoad);
    return () => {
      iframe.removeEventListener('load', handleLoad);
      ro?.disconnect();
    };
  }, [srcDoc]);

  return (
    <div className="html-frame-wrap">
      {hasRemoteContent && !allowRemote && (
        <div className="remote-content-banner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={14} />
            <span>此邮件包含远程图片或样式资源，已阻止自动加载以保护隐私。</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={alwaysAllowRemote}
                onChange={(e) => {
                  const val = e.target.checked;
                  setAlwaysAllowRemote(val);
                  try {
                    localStorage.setItem(REMOTE_PREF_KEY, val ? '1' : '0');
                  } catch {
                    // Ignore
                  }
                }}
              />
              始终加载远程内容
            </label>
            <button className="btn btn-sm" onClick={() => setAllowOnce(true)}>
              加载远程内容
            </button>
          </div>
        </div>
      )}

      <iframe
        ref={iframeRef}
        title="Email HTML Content"
        className="html-message-iframe"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={srcDoc}
        style={{ height: `${frameHeight}px` }}
      />
    </div>
  );
};
