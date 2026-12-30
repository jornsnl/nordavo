# Urenregistratie in Work (vervanger van Clockify)

Uren schrijven gebeurt in Work, naast de taken. Het vervangt Clockify voor het team en voor freelancers. Besluit Julius (30 december 2026): alleen wat nodig is, geen timer, geen screenshots of monitoring, geen facturen (dat doet Moneybird).

## Wat zit erin

| Onderdeel | Route | Wat het doet |
| --- | --- | --- |
| My time | `/work/time` | Uren loggen (project of *geen project*, dag, uren als 1,5 / 1:30 / 90m of een begin en eindtijd, wat je deed) en je week zien met totalen per dag. Aanpassen en verwijderen zolang de maand niet is goedgekeurd. Standaard staat *Nordavo (no project)* gekozen: één blok voor de dag, over alles heen, zoals Julius in Clockify werkte |
| Time op een taak | `/work/tasks/<id>` | Kaart *Time*: uren direct op de taak loggen, met de titel van de taak als omschrijving; toont wat er al op staat |
| Team hours | `/work/w/<slug>/time` | Per maand: uren per persoon en per project. Voor freelancers met een uurtarief ook tarief, bedrag, en de knop *Approve month*. Klik een naam voor alle regels van die maand. Tarieven instellen. Export naar CSV |
| Export | `/work/w/<slug>/time/export?month=2026-12` | CSV met een regel per entry en daaronder een samenvatting per persoon (uren, tarief, bedrag, goedgekeurd). Alleen admins |
| Mijn export | `/work/time/export?month=2026-12` | Je eigen uren van een maand als CSV, over al je workspaces (optioneel `&workspace=<slug>`), met een totaal per workspace. Voor iedereen, ook freelancers; knoppen op My time |
| MCP | `list_time_entries`, `time_report`, `log_time`, `update_time_entry`, `delete_time_entry` | Zie [mcp.md](mcp.md). Tarieven en goedkeuren blijven bij een mens in het portaal |

## Wie ziet en doet wat

- Uren schrijf je alleen in een **gedeelde workspace** (Nordavo, KG): in een project dat je kunt openen, of zonder project (dan tellen ze alleen voor de workspace). Niet in je inbox of een privé workspace. Een taak koppelen kan alleen met het project van die taak.
- Een regel is maximaal 24 uur. Een blok over middernacht log je als duur. Begin en eind staan in de eigen tijdzone van de persoon.
- Iedereen ziet zijn **eigen** uren. Een **admin van de workspace** ziet die van iedereen en kan voor een ander loggen.
- Een freelancer (gast) logt alleen in de projecten waar hij in zit.
- Een **uurtarief** (EUR of INR, vanaf een datum) zet een admin. Alleen admins en de persoon zelf zien het. Een nieuw tarief vanaf een datum laat oudere dagen op het oude tarief.
- **Goedkeuren** geldt alleen voor mensen met een uurtarief. Het team (zonder tarief) logt gewoon, zonder goedkeurstap, en er gaat nooit iets op slot.
- Een goedgekeurde maand bewaart uren en bedrag zoals ze op dat moment waren en zit op slot: geen nieuwe, gewijzigde of verwijderde regels, ook niet door een admin. *Reopen* haalt het slot eraf.

## Hoe het is gebouwd

Migratie [20261230000000_work_time.sql](../supabase/migrations/20261230000000_work_time.sql), test [work_time.test.sql](../supabase/tests/work_time.test.sql).

| Tabel | Wat |
| --- | --- |
| `work_time_entries` | Een regel per blok: workspace, project, optioneel taak, persoon, dag, minuten, optioneel begin en eind, omschrijving. `external_source` en `external_id` voor imports (Clockify) |
| `work_time_rates` | Uurtarief per persoon per workspace vanaf `valid_from` |
| `work_time_approvals` | Goedgekeurde maand per persoon: minuten, bedrag, valuta, door wie en wanneer |

- **Lezen** via RLS: eigen rijen, of alles voor `work_my_role(workspace) = 'admin'`.
- **Schrijven** alleen via de functies `work_log_time`, `work_update_time_entry`, `work_delete_time_entry`, `work_set_time_rate`, `work_approve_time_month` en `work_reopen_time_month` (security definer, met `p_actor` voor de API). De controles staan in `work_private.check_time_entry`.
- **Maandoverzicht**: `work_time_month_report` rekent per persoon de uren, de verdeling per project en het bedrag (uren keer het tarief dat op die dag gold).
- De schermen staan in `src/app/work/(app)/time`, `src/app/work/(app)/w/[slug]/time` en `src/components/work/time-forms.tsx`; schrijven in `src/app/work/time-actions.ts`, lezen in `src/lib/work/time-data.ts`, rekenhulp in `src/lib/work/hours.ts` (test `tests/work-hours.test.ts`).

## Van Clockify naar Work

1. Migratie uitvoeren en deployen.
2. De uren uit Clockify overzetten met Claude: `log_time` per Clockify entry, zonder project, met `clockify_id` (een tweede run zet niets dubbel), `seconds` (de duur uit Clockify, afgerond op hele minuten) en begin en eind. Een import mag langer dan 24 uur zijn (het blok van 60 uur van 9 november 2026), een blok over middernacht komt over als duur zonder tijden, en een lege omschrijving wordt *(no description)*. Het gratis plan van Clockify geeft rapporten per maand, dus de export gaat maand voor maand.
   Getest op een kopie (30 december 2026) met alle uren van november en december: december gelijk aan Clockify (82:18), november 120:01 tegen 120:00:30, doordat per regel op hele minuten wordt afgerond.
3. Twee weken naast elkaar draaien, daarna Clockify niet meer gebruiken (het gratis plan hoeft niet opgezegd te worden).
