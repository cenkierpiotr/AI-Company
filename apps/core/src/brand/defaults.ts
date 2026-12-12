// Domyslne szablony (szkic codiX, przeglad czlowieka przed zatwierdzeniem w instancji).
export const DEFAULT_TEMPLATES: Record<'letterhead' | 'footer' | 'signature', string> = {
  letterhead: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px 0;">
  <div style="border-bottom:2px solid #2c3e50;padding-bottom:12px;margin-bottom:24px;">
    <h1 style="margin:0;font-size:22px;color:#2c3e50;">{{company_name}}</h1>
    <p style="margin:4px 0 0;font-size:13px;color:#555;">{{company_line}}</p>
  </div>
  <div style="font-size:14px;line-height:1.6;color:#333;">{{body}}</div>
  <div style="margin-top:32px;font-size:11px;color:#888;">{{ai_footer}}</div>
</div>`,

  footer: `<div style="font-family:Arial,sans-serif;max-width:600px;margin-top:24px;padding-top:12px;border-top:1px solid #ddd;">
  <p style="margin:0;font-size:13px;font-weight:bold;color:#2c3e50;">{{company_name}}</p>
  <p style="margin:4px 0 0;font-size:12px;color:#666;">{{company_line}}</p>
  <p style="margin:8px 0 0;font-size:11px;color:#999;">{{ai_footer}}</p>
</div>`,

  signature: `<div style="font-family:Arial,sans-serif;margin-top:20px;padding-top:12px;border-top:1px solid #e0e0e0;">
  <p style="margin:0;font-size:14px;font-weight:bold;color:#2c3e50;">{{display_name}}</p>
  <p style="margin:2px 0 0;font-size:13px;color:#666;">{{role_title}}</p>
</div>`,
};
