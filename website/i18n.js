(function () {
  var STORAGE_KEY = "mail_hub_lang";

  var TRANSLATIONS = {
    en: {
      "nav.home": "Home",
      "nav.privacy": "Privacy Policy",
      "nav.terms": "Terms of Service",
      "footer.copy": '© 2026 Mail Hub · Contact: <a href="mailto:sunyang.iot@gmail.com">sunyang.iot@gmail.com</a>',

      "home.pageTitle": "Mail Hub — Local-First Multi-Account Email Client & MCP Server",
      "home.pageDesc": "Mail Hub is a local-first desktop app, CLI, and MCP server for unified management of Gmail, NetEase 163 Mail, and standard IMAP/SMTP accounts with local encrypted secret storage.",
      "home.badge1": "Local-First Desktop & CLI",
      "home.badge2": "Encrypted Secret Vault",
      "home.badge3": "MCP Compatible",
      "home.title": "Mail Hub — Unified Local Email Management",
      "home.lead": "Mail Hub is a local-first desktop email application, CLI tool, and Model Context Protocol (MCP) server for managing Gmail, NetEase 163 Mail, and standard IMAP/SMTP accounts directly from your own device.",
      "home.ctaPrivacy": "Privacy Policy",
      "home.ctaTerms": "Terms of Service",
      "home.card1Title": "100% Local Execution",
      "home.card1Desc": "Mail Hub connects directly from your machine to Google Gmail and other configured mail servers. No Mail Hub backend server proxies, collects, or stores your email messages or OAuth tokens.",
      "home.card2Title": "Local Encrypted Vault",
      "home.card2Desc": "Account credentials and OAuth2 refresh tokens are encrypted locally in <code>~/.config/mail-hub/vault.enc</code> using AES-256-GCM + scrypt (with optional macOS Keychain or 1Password CLI integration), never exposed to AI models.",
      "home.card3Title": "OAuth2 Loopback + PKCE",
      "home.card3Desc": "Gmail authentication uses Google’s native desktop OAuth2 flow over a local loopback listener (<code>127.0.0.1</code>) with <code>S256</code> PKCE verification so passwords are never entered into third-party forms.",
      "home.card4Title": "Granular Per-Account Permissions",
      "home.card4Desc": "Read, search, draft creation, and mark-as-read are enabled conservatively by default, while move, send, and delete actions remain disabled per account until explicitly enabled by the user.",
      "home.apiTitle": "Google API Data Usage",
      "home.apiDesc": "When you sign in with Google, Mail Hub requests access to your Google email address (<code>openid</code>, <code>email</code>, <code>profile</code>) and Gmail IMAP/SMTP mail access (<code>https://mail.google.com/</code>) solely to let you read, search, organize, draft, and send emails within the local Mail Hub client according to your configured per-account permissions.",
      "home.apiCallout": 'Mail Hub’s use and transfer of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">Google API Services User Data Policy</a>, including the Limited Use requirements. Review our <a href="/privacy">Privacy Policy</a> and <a href="/terms">Terms of Service</a> for full details.',

      "privacy.pageTitle": "Privacy Policy — Mail Hub",
      "privacy.pageDesc": "Privacy Policy for Mail Hub: local-first email management, local encrypted credential storage, and Google API Services User Data Policy compliance.",
      "privacy.title": "Privacy Policy",
      "privacy.meta": 'Effective Date: December 14, 2026 · Application: Mail Hub · Developer Contact: <a href="mailto:sunyang.iot@gmail.com">sunyang.iot@gmail.com</a>',
      "privacy.s1Title": "1. Overview & Local-First Architecture",
      "privacy.s1P1": "Mail Hub is a local-first desktop application, command-line tool, and local MCP server designed to unify multiple email accounts (such as Gmail, NetEase 163 Mail, and custom IMAP/SMTP accounts) on your own computer.",
      "privacy.s1P2": "All connections to mail servers occur directly between your device and your chosen email provider. Mail Hub does not operate any remote cloud backend, telemetry server, or third-party analytics service that collects, stores, proxies, or transmits your emails, contacts, or credentials.",
      "privacy.s2Title": "2. Google User Data We Access & Purpose",
      "privacy.s2P1": "When you connect a Gmail account via Google OAuth 2.0, Mail Hub requests only the permissions required for desktop mail client functionality:",
      "privacy.s2Li1": "<strong>Profile &amp; Email Identity (<code>openid</code>, <code>email</code>, <code>profile</code>):</strong> Used strictly to identify the signed-in Gmail address and configure your local account entry.",
      "privacy.s2Li2": "<strong>Gmail IMAP/SMTP Access (<code>https://mail.google.com/</code>):</strong> Used strictly on your local device to synchronize folders, list and search messages, read email content, create drafts, mark messages as read/unread, and execute user-initiated move, send, or delete actions when explicitly enabled in your local account policy.",
      "privacy.s3Title": "3. Local Credential Storage & Security",
      "privacy.s3Li1": "OAuth2 refresh tokens, client credentials, and mail authorization passwords are stored locally on your machine—either encrypted with AES-256-GCM + scrypt inside <code>~/.config/mail-hub/vault.enc</code> (master key optionally protected by macOS Keychain) or referenced via your local 1Password CLI (<code>op://</code>).",
      "privacy.s3Li2": "Credentials are never written in plaintext inside <code>accounts.json</code> and are never exposed to external AI models or third-party servers.",
      "privacy.s3Li3": "OAuth2 authentication runs locally via an ephemeral loopback callback (<code>127.0.0.1</code>) using PKCE (<code>S256</code>).",
      "privacy.s4Title": "4. Google API Services User Data Policy — Limited Use Disclosure",
      "privacy.s4Callout": 'Mail Hub’s use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">Google API Services User Data Policy</a>, including the Limited Use requirements.',
      "privacy.s4Li1": "Mail Hub does <strong>not</strong> sell Google user data or share it with advertisers, data brokers, or unauthorized third parties.",
      "privacy.s4Li2": "Mail Hub does <strong>not</strong> use Google Workspace or Gmail user data for advertising or to train generalized artificial intelligence or machine learning models.",
      "privacy.s4Li3": "Human access to your email data does not occur because no email data is transmitted to the developer.",
      "privacy.s5Title": "5. Data Retention, Deletion & Revocation",
      "privacy.s5Li1": "You retain complete control over your local configuration and tokens. Removing an account inside Mail Hub or deleting the <code>~/.config/mail-hub/</code> directory permanently deletes all locally stored account metadata and encrypted credentials.",
      "privacy.s5Li2": 'You can revoke Mail Hub’s access to your Google account at any time from <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">Google Account Permissions</a>.',
      "privacy.s6Title": "6. Contact Us",
      "privacy.s6P1": 'If you have any questions about this Privacy Policy or Mail Hub’s data practices, please contact: <a href="mailto:sunyang.iot@gmail.com">sunyang.iot@gmail.com</a>.',

      "terms.pageTitle": "Terms of Service — Mail Hub",
      "terms.pageDesc": "Terms of Service for Mail Hub local-first email application, CLI, and MCP server.",
      "terms.title": "Terms of Service",
      "terms.meta": 'Effective Date: December 14, 2026 · Application: Mail Hub · Developer Contact: <a href="mailto:sunyang.iot@gmail.com">sunyang.iot@gmail.com</a>',
      "terms.s1Title": "1. Acceptance of Terms",
      "terms.s1P1": 'By installing, launching, or using Mail Hub (including its desktop application, CLI, and local MCP server), you agree to be bound by these Terms of Service and our <a href="/privacy">Privacy Policy</a>.',
      "terms.s2Title": "2. Scope of the Software",
      "terms.s2P1": "Mail Hub is a local-first client utility that connects directly from your personal computer to third-party email providers via standard IMAP, SMTP, and OAuth2 protocols. You remain solely responsible for maintaining the security of your device, local vault master key, macOS Keychain, or 1Password vault.",
      "terms.s3Title": "3. User Responsibilities & Account Permissions",
      "terms.s3Li1": "You must comply with the acceptable use policies and terms of service of your respective email providers (including Google Gmail and NetEase 163 Mail).",
      "terms.s3Li2": "Mail Hub provides per-account permission switches (such as Read, Draft, Mark Read, Move, Send, and Delete). You are responsible for reviewing and authorizing write, send, or delete actions triggered locally or through connected local MCP agents.",
      "terms.s3Li3": "You may not use Mail Hub for spam, unauthorized bulk mailing, phishing, or unlawful access to third-party accounts.",
      "terms.s4Title": "4. Third-Party Services",
      "terms.s4P1": "Mail Hub is an independent software tool and is not affiliated with, endorsed by, or sponsored by Google LLC or NetEase, Inc. Availability of Gmail or IMAP/SMTP services depends on your respective provider.",
      "terms.s5Title": "5. Disclaimer of Warranties & Limitation of Liability",
      "terms.s5P1": "Mail Hub is provided on an “AS IS” and “AS AVAILABLE” basis without warranties of any kind, whether express or implied, including implied warranties of merchantability, fitness for a particular purpose, or non-infringement. To the maximum extent permitted by applicable law, the developer shall not be liable for any indirect, incidental, special, or consequential damages, or loss of data arising out of your use or inability to use the software.",
      "terms.s6Title": "6. Changes & Contact",
      "terms.s6P1": 'These Terms may be updated as Mail Hub evolves, with the effective date reflected at the top of this page. For inquiries, contact <a href="mailto:sunyang.iot@gmail.com">sunyang.iot@gmail.com</a>.'
    },

    zh: {
      "nav.home": "首页",
      "nav.privacy": "隐私权政策",
      "nav.terms": "服务条款",
      "footer.copy": '© 2026 Mail Hub · 联系邮箱：<a href="mailto:sunyang.iot@gmail.com">sunyang.iot@gmail.com</a>',

      "home.pageTitle": "Mail Hub — 本地优先的多邮箱客户端与 MCP 服务",
      "home.pageDesc": "Mail Hub 是一款本地优先的桌面应用、命令行工具与 MCP 服务，用于在本地加密保管凭证并统一管理 Gmail、网易 163 邮箱及标准 IMAP/SMTP 账号。",
      "home.badge1": "纯本地桌面应用与 CLI",
      "home.badge2": "本地加密密钥库",
      "home.badge3": "兼容 MCP 协议",
      "home.title": "Mail Hub — 本地多邮箱统一管理",
      "home.lead": "Mail Hub 是一款本地优先的桌面邮箱应用、命令行工具与 Model Context Protocol (MCP) 服务，直接在您的个人设备上统一管理 Gmail、网易 163 邮箱以及标准 IMAP/SMTP 账号。",
      "home.ctaPrivacy": "隐私权政策",
      "home.ctaTerms": "服务条款",
      "home.card1Title": "100% 纯本地运行",
      "home.card1Desc": "Mail Hub 直接从您的设备连接至 Google Gmail 及其他配置的邮件服务器。不存在任何远程后端服务器代收、收集或存储您的邮件正文与 OAuth 凭证。",
      "home.card2Title": "本地加密密钥库",
      "home.card2Desc": "账号授权码与 OAuth2 Refresh Token 均通过 AES-256-GCM + scrypt 加密保存在本地 <code>~/.config/mail-hub/vault.enc</code>（可选配合 macOS 钥匙串或 1Password CLI），永不暴露给 AI 模型。",
      "home.card3Title": "OAuth2 本地回环 + PKCE 授权",
      "home.card3Desc": "Gmail 登录采用 Google 原生桌面端 OAuth2 授权流程，通过本地回环地址（<code>127.0.0.1</code>）与 <code>S256</code> PKCE 校验完成，无需在第三方表单中输入账号密码。",
      "home.card4Title": "分账号细粒度权限控制",
      "home.card4Desc": "默认仅保守开启读取、搜索、创建草稿与标记已读权限；移动、发送与删除邮件等高风险操作默认关闭，可按账号单独开关控制。",
      "home.apiTitle": "Google API 数据使用说明",
      "home.apiDesc": "当您使用 Google 账号登录时，Mail Hub 仅请求读取您的 Google 邮箱身份（<code>openid</code>、<code>email</code>、<code>profile</code>）以及 Gmail IMAP/SMTP 邮件访问权限（<code>https://mail.google.com/</code>），专门用于在本地客户端中按照您设定的权限读取、检索、整理、撰写及发送邮件。",
      "home.apiCallout": 'Mail Hub 对从 Google API 获取的信息的使用与传输严格遵守 <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">Google API 服务用户数据政策（Google API Services User Data Policy）</a>，包括其中的受限使用（Limited Use）要求。完整说明请参阅我们的<a href="/privacy">隐私权政策</a>与<a href="/terms">服务条款</a>。',

      "privacy.pageTitle": "隐私权政策 — Mail Hub",
      "privacy.pageDesc": "Mail Hub 隐私权政策：说明纯本地邮箱连接架构、本地加密凭证存储以及 Google API 用户数据受限使用合规承诺。",
      "privacy.title": "隐私权政策",
      "privacy.meta": '生效日期：2026 年 12 月 14 日 · 应用名称：Mail Hub · 开发者联系：<a href="mailto:sunyang.iot@gmail.com">sunyang.iot@gmail.com</a>',
      "privacy.s1Title": "1. 概述与纯本地架构",
      "privacy.s1P1": "Mail Hub 是一款运行在您个人电脑上的本地优先桌面应用、命令行工具及本地 MCP 服务，旨在统一管理多个邮箱账号（如 Gmail、网易 163 邮箱及自定义 IMAP/SMTP 邮箱）。",
      "privacy.s1P2": "所有邮件服务器连接均直接发生在您的设备与对应邮箱服务商之间。Mail Hub 不运行任何远程云端后端、遥测服务或第三方统计分析服务，也不会收集、存储、中转或传输您的邮件内容、联系人或登录凭证。",
      "privacy.s2Title": "2. 访问的 Google 用户数据及用途",
      "privacy.s2P1": "当您通过 Google OAuth 2.0 连接 Gmail 账号时，Mail Hub 仅请求桌面邮件客户端正常运作所必需的权限：",
      "privacy.s2Li1": "<strong>基础资料与邮箱身份（<code>openid</code>、<code>email</code>、<code>profile</code>）：</strong>仅用于识别当前授权登录的 Gmail 邮箱地址，并在本地配置对应账号条目。",
      "privacy.s2Li2": "<strong>Gmail IMAP/SMTP 邮件访问（<code>https://mail.google.com/</code>）：</strong>仅在您的本地设备上使用，用于同步文件夹、列出和搜索邮件、读取邮件正文、保存草稿、标记已读/未读，以及在您本地明确开启权限时执行由您发起的移动、发送或删除操作。",
      "privacy.s3Title": "3. 本地凭证加密与安全存储",
      "privacy.s3Li1": "OAuth2 Refresh Token、客户端凭证及邮箱授权密码均仅保存在您的本地设备中——可选择使用 AES-256-GCM + scrypt 加密存放在 <code>~/.config/mail-hub/vault.enc</code>（主密钥可选由 macOS 钥匙串保护），或通过您本地的 1Password CLI（<code>op://</code>）按需读取。",
      "privacy.s3Li2": "任何凭证均不会以明文形式写入 <code>accounts.json</code>，也不会传递给外部 AI 模型或第三方服务器。",
      "privacy.s3Li3": "OAuth2 授权回调通过本地临时回环端口（<code>127.0.0.1</code>）并启用 PKCE（<code>S256</code>）校验在本地完成。",
      "privacy.s4Title": "4. Google API 服务用户数据政策 — 受限使用（Limited Use）声明",
      "privacy.s4Callout": 'Mail Hub 对从 Google API 获取的数据的使用及向其他应用的传输将严格遵守 <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">Google API 服务用户数据政策（Google API Services User Data Policy）</a>，包括受限使用（Limited Use）要求。',
      "privacy.s4Li1": "Mail Hub <strong>不会</strong>出售您的 Google 用户数据，也不会将其共享给广告商、数据经纪商或任何未授权的第三方。",
      "privacy.s4Li2": "Mail Hub <strong>不会</strong>将 Google Workspace 或 Gmail 用户数据用于广告投放，也不会用于训练通用人工智能或机器学习模型。",
      "privacy.s4Li3": "由于没有任何邮件数据传输至开发者服务器，开发者无法通过人工方式访问您的邮件数据。",
      "privacy.s5Title": "5. 数据保留、删除与撤销授权",
      "privacy.s5Li1": "您对本地配置和授权令牌拥有完全控制权。在 Mail Hub 中移除账号或删除本地 <code>~/.config/mail-hub/</code> 目录，即可永久清除所有本地保存的账号配置与加密凭证。",
      "privacy.s5Li2": '您也可以随时前往 <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">Google 账号权限管理页面</a> 撤销 Mail Hub 对您 Google 账号的访问授权。',
      "privacy.s6Title": "6. 联系我们",
      "privacy.s6P1": '如果您对本隐私权政策或 Mail Hub 的数据处理方式有任何疑问，请联系：<a href="mailto:sunyang.iot@gmail.com">sunyang.iot@gmail.com</a>。',

      "terms.pageTitle": "服务条款 — Mail Hub",
      "terms.pageDesc": "Mail Hub 本地优先邮箱桌面应用、CLI 与 MCP 服务的使用条款。",
      "terms.title": "服务条款",
      "terms.meta": '生效日期：2026 年 12 月 14 日 · 应用名称：Mail Hub · 开发者联系：<a href="mailto:sunyang.iot@gmail.com">sunyang.iot@gmail.com</a>',
      "terms.s1Title": "1. 条款接受",
      "terms.s1P1": '当您安装、启动或使用 Mail Hub（包括桌面应用、命令行工具及本地 MCP 服务）时，即表示您同意受本服务条款及<a href="/privacy">隐私权政策</a>的约束。',
      "terms.s2Title": "2. 软件范围",
      "terms.s2P1": "Mail Hub 是一款本地优先的客户端工具，直接从您的个人计算机通过标准 IMAP、SMTP 与 OAuth2 协议连接至第三方邮箱服务商。您需自行妥善保管您的设备安全、本地密钥库主密钥、macOS 钥匙串或 1Password 保管库。",
      "terms.s3Title": "3. 用户责任与账号权限控制",
      "terms.s3Li1": "您在使用本软件时须遵守对应邮箱服务商（包括 Google Gmail 与网易 163 邮箱）的服务条款与合理使用政策。",
      "terms.s3Li2": "Mail Hub 提供按账号独立的权限开关（读取、保存草稿、标记已读、移动、发送、删除等）。您有责任审慎配置并确认本地或通过本地 MCP Agent 触发的写入、发送或删除操作。",
      "terms.s3Li3": "您不得利用 Mail Hub 发送垃圾邮件、未经授权的批量营销邮件、实施网络钓鱼或进行任何非法访问第三方账号的行为。",
      "terms.s4Title": "4. 第三方服务独立性",
      "terms.s4P1": "Mail Hub 是一款独立软件工具，与 Google LLC 或网易公司（NetEase, Inc.）不存在隶属、背书或赞助关系。Gmail 或标准 IMAP/SMTP 服务的可用性取决于您所使用的邮件服务商。",
      "terms.s5Title": "5. 免责声明与责任限制",
      "terms.s5P1": "Mail Hub 按“现状（AS IS）”及“可用（AS AVAILABLE）”基础提供，不附带任何明示或暗示的担保，包括但不限于适销性、特定用途适用性及不侵权的暗示担保。在适用法律允许的最大范围内，开发者不对因使用或无法使用本软件而导致的任何间接、附带、特殊或后果性损害或数据丢失承担责任。",
      "terms.s6Title": "6. 条款变更与联系方式",
      "terms.s6P1": '本服务条款可能会随 Mail Hub 的功能演进而更新，最新生效日期将展示于本页顶部。如有任何疑问，请联系 <a href="mailto:sunyang.iot@gmail.com">sunyang.iot@gmail.com</a>。'
    }
  };

  if (typeof globalThis !== "undefined") {
    globalThis.MAIL_HUB_TRANSLATIONS = TRANSLATIONS;
  }

  function normalizeLang(value) {
    if (!value || typeof value !== "string") return null;
    var lower = value.toLowerCase();
    if (lower === "zh" || lower.indexOf("zh-") === 0 || lower.indexOf("zh_") === 0) return "zh";
    if (lower === "en" || lower.indexOf("en-") === 0 || lower.indexOf("en_") === 0) return "en";
    return null;
  }

  function detectInitialLang() {
    try {
      var params = new URLSearchParams(window.location.search);
      var fromQuery = normalizeLang(params.get("lang"));
      if (fromQuery) {
        try {
          window.localStorage.setItem(STORAGE_KEY, fromQuery);
        } catch (_) {}
        return fromQuery;
      }
    } catch (_) {}

    try {
      var stored = normalizeLang(window.localStorage.getItem(STORAGE_KEY));
      if (stored) return stored;
    } catch (_) {}

    if (typeof navigator !== "undefined") {
      var browserLang = normalizeLang(navigator.language || (navigator.languages && navigator.languages[0]));
      if (browserLang) return browserLang;
    }
    return "en";
  }

  function applyLang(lang) {
    var locale = lang === "zh" ? "zh" : "en";
    var dict = TRANSLATIONS[locale];
    if (!dict) return;

    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";

    var titleKey = document.body && document.body.dataset ? document.body.dataset.pageTitleKey : null;
    if (titleKey && dict[titleKey]) {
      document.title = dict[titleKey];
    }

    var descKey = document.body && document.body.dataset ? document.body.dataset.pageDescKey : null;
    if (descKey && dict[descKey]) {
      var meta = document.querySelector('meta[name="description"]');
      if (meta) {
        meta.setAttribute("content", dict[descKey]);
      }
    }

    var textNodes = document.querySelectorAll("[data-i18n]");
    for (var i = 0; i < textNodes.length; i++) {
      var el = textNodes[i];
      var key = el.getAttribute("data-i18n");
      if (key && dict[key] !== undefined) {
        el.textContent = dict[key];
      }
    }

    var htmlNodes = document.querySelectorAll("[data-i18n-html]");
    for (var j = 0; j < htmlNodes.length; j++) {
      var htmlEl = htmlNodes[j];
      var htmlKey = htmlEl.getAttribute("data-i18n-html");
      if (htmlKey && dict[htmlKey] !== undefined) {
        htmlEl.innerHTML = dict[htmlKey];
      }
    }

    var buttons = document.querySelectorAll("[data-set-lang]");
    for (var k = 0; k < buttons.length; k++) {
      var btn = buttons[k];
      var isActive = btn.getAttribute("data-set-lang") === locale;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
    }
  }

  function setLang(lang) {
    var locale = lang === "zh" ? "zh" : "en";
    try {
      window.localStorage.setItem(STORAGE_KEY, locale);
    } catch (_) {}
    applyLang(locale);
  }

  function init() {
    applyLang(detectInitialLang());
    var buttons = document.querySelectorAll("[data-set-lang]");
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].addEventListener("click", function (event) {
        var targetLang = event.currentTarget.getAttribute("data-set-lang");
        setLang(targetLang);
      });
    }
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
  }
})();
