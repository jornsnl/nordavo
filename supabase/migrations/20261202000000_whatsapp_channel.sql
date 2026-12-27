-- WhatsApp as a channel of a contact moment (feedback Julius, december 2026):
-- on the call sheet the team logs a WhatsApp they sent from their phone, so
-- the history of a lead is complete. The portal does not read WhatsApp; this
-- only allows the value. Nothing else changes.

alter table public.activities drop constraint if exists activities_channel_check;
alter table public.activities add constraint activities_channel_check
  check (channel in ('bellen', 'mail', 'linkedin', 'whatsapp', 'meeting', 'system'));
