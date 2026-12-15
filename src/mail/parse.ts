import { simpleParser, type AddressObject, type EmailAddress } from 'mailparser';
import type { AddressInfo, AttachmentMeta } from '../types.js';

export interface ParsedAttachment extends AttachmentMeta {
  content: Buffer;
}

export interface ParsedMessage {
  text: string;
  html?: string;
  preview: string;
  headers: {
    messageId?: string;
    inReplyTo?: string;
    references?: string[];
    subject: string;
    from: AddressInfo[];
    to: AddressInfo[];
    cc: AddressInfo[];
    replyTo: AddressInfo[];
    date?: string;
  };
  attachments: ParsedAttachment[];
}

export function flattenMailparserAddress(
  obj?: AddressObject | AddressObject[]
): AddressInfo[] {
  if (!obj) return [];
  const arr = Array.isArray(obj) ? obj : [obj];
  const out: AddressInfo[] = [];
  for (const item of arr) {
    if (Array.isArray(item.value)) {
      for (const addr of item.value as EmailAddress[]) {
        out.push({
          name: addr.name || undefined,
          address: addr.address || undefined,
        });
      }
    }
  }
  return out;
}

export function stripHtmlBasic(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildPreviewText(text: string): string {
  if (!text) return '';
  return text.replace(/\s+/g, ' ').trim().slice(0, 200);
}

export function safeFilename(name: string | undefined, idx: number): string {
  const cleaned = (name || '')
    .replace(/[/\\:\0\r\n\t]+/g, '_')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return `attachment-${idx + 1}`;
  }
  return cleaned;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function parseMessageSource(source: Buffer): Promise<ParsedMessage> {
  const parsed = await simpleParser(source, { keepCidLinks: true });
  const rawHtml =
    typeof parsed.html === 'string' && parsed.html.trim() ? parsed.html : undefined;
  let text = parsed.text?.trim() || '';
  if (!text && rawHtml) {
    text = stripHtmlBasic(rawHtml);
  }

  const refs = Array.isArray(parsed.references)
    ? parsed.references
    : parsed.references
    ? [parsed.references]
    : undefined;

  const attachments: ParsedAttachment[] = (parsed.attachments || []).map((att, idx) => {
    const rawCid = att.cid || att.contentId || undefined;
    const cleanCid = rawCid ? rawCid.replace(/^<|>$/g, '').trim() : undefined;
    const isCidReferenced =
      Boolean(cleanCid && rawHtml) &&
      new RegExp(`cid:${escapeRegExp(cleanCid!)}`, 'i').test(rawHtml!);
    const inline = Boolean(
      cleanCid &&
        (att.related ||
          att.contentDisposition?.toLowerCase() === 'inline' ||
          isCidReferenced)
    );
    const content = Buffer.isBuffer(att.content)
      ? att.content
      : Buffer.from(att.content || '');

    return {
      index: idx,
      filename: att.filename ? safeFilename(att.filename, idx) : undefined,
      contentType: att.contentType || 'application/octet-stream',
      size: typeof att.size === 'number' ? att.size : content.length,
      contentDisposition: att.contentDisposition || undefined,
      contentId: cleanCid || undefined,
      inline,
      content,
    };
  });

  return {
    text,
    html: rawHtml,
    preview: buildPreviewText(text),
    headers: {
      messageId: parsed.messageId || undefined,
      inReplyTo: parsed.inReplyTo || undefined,
      references: refs,
      subject: parsed.subject || '(无主题)',
      from: flattenMailparserAddress(parsed.from),
      to: flattenMailparserAddress(parsed.to),
      cc: flattenMailparserAddress(parsed.cc),
      replyTo: flattenMailparserAddress(parsed.replyTo),
      date: parsed.date ? parsed.date.toISOString() : undefined,
    },
    attachments,
  };
}
