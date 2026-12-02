const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// One branded HTML layout for every email. Tables + inline styles = works in Gmail/Outlook/mobile.
export function emailHtml({ title, intro, rows = [], buttonText, buttonUrl, footer }) {
  const details = rows.length
    ? `<table role="presentation" width="100%" style="margin:18px 0;border-collapse:collapse">${rows.map(([k, v]) =>
      `<tr><td style="padding:8px 0;color:#6b7280;font-size:14px;width:36%">${esc(k)}</td><td style="padding:8px 0;color:#111827;font-size:14px;font-weight:600">${esc(v)}</td></tr>`).join('')}</table>`
    : '';
  const button = buttonText && buttonUrl
    ? `<p style="margin:26px 0"><a href="${esc(buttonUrl)}" style="background:#6d4aff;color:#ffffff;text-decoration:none;padding:12px 26px;border-radius:999px;font-weight:600;font-size:15px;display:inline-block">${esc(buttonText)}</a></p>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="560" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden">
<tr><td style="background:#0b0c17;padding:22px 28px;color:#ffffff;font-size:22px;font-weight:700">Event<span style="color:#937aff">Sphere</span></td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 10px;font-size:22px;color:#111827">${esc(title)}</h1>
<p style="margin:0;color:#374151;font-size:15px;line-height:1.6;white-space:pre-line">${esc(intro)}</p>
${details}${button}
${footer ? `<p style="margin:0;color:#6b7280;font-size:13px;line-height:1.6">${esc(footer)}</p>` : ''}
</td></tr>
<tr><td style="padding:16px 28px;background:#f9fafb;color:#9ca3af;font-size:12px">You received this email because you have an EventSphere account.</td></tr>
</table></td></tr></table></body></html>`;
}
