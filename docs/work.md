# Work: de eigen takentool (vervanger van ClickUp)

Work staat op `/work` en doet wat we ClickUp in de praktijk lieten doen: opdrachten uitzetten, voortgang volgen en werk reviewen. Freelancers werken mee in afgeschermde projecten. De oorspronkelijke briefing staat in [work-briefing.md](work-briefing.md).

Het grootste probleem dat het oplost: taken bleven op Review hangen omdat de reviewer geen seintje kreeg. In Work gaat er een mail naar de reviewer op het moment dat een taak naar Review gaat, en heeft de reviewer een eigen tabblad *To review* met een teller in het menu.

De interface is Engels (team in Nederland en Bangalore, freelancers overal). Taken zelf mogen in elke taal.

## Wat zit erin

| Onderdeel | Route | Wat het doet |
| --- | --- | --- |
| Add a task | `/work/add` | Eén veld met de focus: typen, Enter, klaar. Gaat naar je inbox, of kies een project. Ook offline, als snelkoppeling *Add task* op het beginscherm en in een smal zijpaneel (Sidepad) |
| Inbox | `/work/projects/<inbox>` | Je eigen inbox, bovenaan de zijbalk. Wat je snel invoert of Claude zonder project aanmaakt, komt hier; verplaats het later naar een project |
| My overview | `/work` | Over alle workspaces heen: *My tasks* (gegroepeerd op deadline: Overdue, Today, This week, Later, No date), *To review*, *Today and overdue*. Filters op workspace, project en status, prioriteit als gekleurde chips. Lijst of bord (*List*, *Board*). |
| Workspace | `/work/w/<slug>` | Projecten van de workspace, nieuw project |
| Project | `/work/projects/<id>` | Open taken gegroepeerd op deadline (met *Everything* ook Done en Cancelled), of een bord met een kolom per status. Filters op status en eigenaar, prioriteit als chips, nieuwe taak (teamleden kunnen meteen een record kiezen) |
| Projectinstellingen | `/work/projects/<id>/settings` | Open of afgeschermd, "guests only see their own tasks", mensen toevoegen en intrekken (met einddatum), gasten uitnodigen, archiveren |
| Taak | `/work/tasks/<id>` | Omschrijving (Markdown), statusknoppen met de reviewregels, eigenaren, reviewer, prioriteit, deadline, subtaken, bijlagen, opmerkingen met @vermeldingen, activiteitenlog, verplaatsen, dupliceren, archiveren. Voor teamleden: het gekoppelde record en de primaire contactpersoon |
| Beheer | `/work/w/<slug>/admin` | Leden en gasten, rollen, einddatum van toegang, deactiveren met overdracht van open taken, uitnodigingen, toegangslog, export |
| Prullenbak | `/work/w/<slug>/trash` | Gearchiveerde taken, 30 dagen terug te zetten |
| Quick log | `/work/log` | In één stap afgerond werk loggen als afgeronde taak |
| My time en Team hours | `/work/time` en `/work/w/<slug>/time` | Urenregistratie (vervanger van Clockify): uren loggen per project of taak, weekoverzicht, maandoverzicht per persoon en project, uurtarieven en maandelijkse goedkeuring voor freelancers, export. Zie [time.md](time.md) |
| Meetings | `/work/meetings` | Een agenda per terugkerend overleg: punten dumpen, doorlopen, besluiten vastleggen, punten als taak doorzetten, afsluiten (zie *Meetings*) |
| Search | `/work/search` | Titel, omschrijving en opmerkingen, binnen wat je mag zien |
| Settings | `/work/settings` | Naam, tijdzone (alle IANA zones, met zoeken en per regio), welke mails je krijgt, API tokens |
| Inloggen | `/work/sign-in` | Google of een inloglink per mail. Gasten kunnen de link ook op `/login` aanvragen; teamleden en klanten loggen in met wachtwoord of passkey |
| Uitnodiging | `/work/invite/<token>` | Landt na inloggen direct in de juiste workspace of het juiste project |
| API | `/api/work/v1` en `/api/work/mcp` | REST en MCP voor Claude en automatiseringen, met de rechten van de gebruiker |

## Structuur en rollen

Workspace → Project → Taak → Subtaak (één niveau).

| Rol (per workspace) | Ziet |
| --- | --- |
| Admin | Alles in de workspace, ook afgeschermde projecten en de prullenbak |
| Member | Alle open projecten en de afgeschermde projecten waar hij in zit |
| Guest | Alleen de projecten waar hij expliciet in zit. Weet niet welke andere projecten bestaan. Met de projectoptie *guests only see their own tasks* alleen de taken waar hij eigenaar, reviewer of maker van is. |

Eén persoon kan in meerdere workspaces zitten met verschillende rollen, bijvoorbeeld member bij Nordavo en guest bij KG. Mijn overzicht toont dan de taken uit beide.

| Actie | Admin | Member | Guest |
| --- | --- | --- | --- |
| Leden en instellingen beheren | ja | nee | nee |
| Project aanmaken | ja | ja | nee |
| Mensen aan project toevoegen | ja | ja, bij projecten waar hij in zit | nee |
| Gast uitnodigen | ja | ja, in projecten waar hij in zit | nee |
| Taken en subtaken maken | ja | ja | ja, binnen zijn projecten |
| Status, opmerkingen, bijlagen | ja | ja | ja, binnen zijn projecten |
| Naar Done zetten | ja | als eigenaar of reviewer | als eigenaar of reviewer |
| Archiveren | ja | eigen taken | nee |
| Andere mensen zien | ja | ja | alleen mensen in zijn projecten (en admins) |
| Exporteren | ja | nee | nee |

### Gasten en freelancers zien alleen Work

Iedereen die je in Work uitnodigt, als admin, member of guest, krijgt in het portaal de rol `external`. Daarmee zie je alleen `/work`: niet het dashboard, niet de klanten, kandidaten, leads of vacatures, en geen andere workspaces. Dat staat niet alleen in de interface, maar wordt afgedwongen in de database (RLS), dus ook via een directe link of de API kom je er niet bij.

Developers en kandidaten van de Academy (portaalrol `developer` of `candidate`) hebben geen Work. Wordt een Work gast developer of kandidaat, dan worden zijn lidmaatschappen gedeactiveerd (in het toegangslog als `deactivated`) en zijn API-tokens ingetrokken; een nieuwe uitnodiging accepteren lukt niet. De database controleert de portaalrol in `work_private.role_in()` (zie `docs/academy.md`, sectie 17).

- Freelancer op één project: nodig uit als **Guest** bij dat project.
- Freelancer op de hele workspace: nodig uit als **Member**. Die ziet alle open projecten van die workspace, en verder niets.

De test [supabase/tests/work_guest_isolation.test.sql](../supabase/tests/work_guest_isolation.test.sql) zet in elke portaaltabel een rij en controleert dat een guest en een member van een workspace er geen enkele kunnen lezen, en alleen hun eigen workspace zien.

Een gedeelde workspace aanmaken kan alleen een beheerder van het Nordavo portaal (`profiles.role = 'admin'`), via **New workspace** in de sidebar. Die wordt de eerste admin.

### Privé workspaces, inbox en archiveren (feedback Julius)

Julius wil Todoist en Akiflow vervangen door Work: alle taken op één plek, zakelijk en privé. Migratie [20261121000000_work_personal.sql](../supabase/migrations/20261121000000_work_personal.sql), test [work_personal.test.sql](../supabase/tests/work_personal.test.sql).

| Onderdeel | Wat |
| --- | --- |
| Privé workspace | Elk teamlid (portaalrol admin of member) maakt er zelf meerdere via **New private workspace** in de sidebar. Alleen de eigenaar en wie de eigenaar zelf uitnodigt (bijvoorbeeld een VA) zit erin; migratie [20261124500000_work_private_invites.sql](../supabase/migrations/20261124500000_work_private_invites.sql). Alleen de eigenaar nodigt uit, niemand anders wordt admin, en taken en reviews gaan alleen naar de eigenaar en actieve leden (triggers op `work_members`, `work_project_members`, `work_invites`, `work_task_assignees` en `work_tasks`, ook voor de API en de secret key). Andere portaaladmins zien hem niet, want wat je in Work ziet volgt je lidmaatschap. De inbox blijft strikt alleen van de eigenaar. Hij begint met een project *Tasks*. `work_workspaces.kind = 'private'`, `owner_id` |
| Inbox | Iedere gebruiker met Work (ook gasten) heeft een eigen inbox: een privé workspace met één project, gemaakt bij het eerste gebruik (`work_ensure_inbox`). Snel invoeren op My overview en `/work/add` gaat standaard naar de inbox; via de MCP ook zonder project. `kind = 'inbox'` |
| Sorteren | Een taak uit je inbox of een privé workspace verplaats je op de taakpagina (*Move to project*) naar elk project dat je kunt openen, ook in een andere workspace; subtaken gaan mee, eigenaren en reviewer zonder toegang tot het nieuwe project vallen weg (jij wordt reviewer). Een taak uit een gedeelde workspace blijft in zijn workspace, en niemand kan iets in de privé workspace van een ander zetten |
| Archiveren | Een workspace admin archiveert onder Manage (*Archive workspace*). Hij verdwijnt uit de sidebar en My overview; projecten en taken blijven, en onder Manage zet je hem terug (*Restore workspace*). In het toegangslog als *Workspace archived* en *Workspace restored*. De inbox kan niet worden gearchiveerd |
| Telefoon en Sidepad | `/work/add` heeft alleen het invoerveld (met de focus) en je inbox eronder, werkt offline en staat als *Add task* in de snelkoppelingen van de app op het beginscherm en in de tabbalk. In een smal venster, zoals de zijbalk van Sidepad, gebruikt Work de telefoonweergave met de tabbalk. Je blijft ingelogd: de sessie wordt bij elk verzoek ververst en loopt pas af als je uitlogt (Sidepad bewaart cookies zoals een gewone browser; log er één keer in) |

### Statussen en review

To do, In progress, Review, Done, en optioneel Cancelled.

- Naar Review: de reviewer krijgt direct een mail. De reviewer is standaard de maker van de taak.
- Naar Done: een eigenaar kiest zelf: direct afvinken (*Mark as done*, vanuit To do of In progress) of *Send to review*. Vanuit Review beslist de reviewer (of een admin). Een eigenaar mag een taak die hij zelf afvinkte weer openen (met een opmerking). Dat geldt ook via de API (migratie `20261123000000_work_owner_complete.sql`).
- Terug uit Review (of Done heropenen): alleen met een opmerking erbij. De eigenaren krijgen een mail.
- Cancelled: de maker, de reviewer of een admin.

## Hoe de rechten zijn afgedwongen

Alles staat in de database ([20261029000000_work.sql](../supabase/migrations/20261029000000_work.sql)), niet alleen in de interface:

- **Lezen** gaat via row level security. De regels staan één keer in het schema `work_private` (`can_view_project`, `can_view_task`, `can_see_user`); de policies roepen ze aan met `auth.uid()`.
- **Schrijven** gaat alleen via de `work_*` functies (security definer), zoals `work_create_task`, `work_set_status`, `work_add_comment`. Ingelogde gebruikers hebben geen insert, update of delete recht op de tabellen zelf, dus die regels zijn niet te omzeilen.
- **Bestanden** staan in de private bucket `work` onder `task/<taak id>/` en volgen de rechten van hun taak. Downloaden kan alleen via `/work/files/<id>`, dat een link maakt die 60 seconden werkt, en alleen voor wie de taak mag openen.
- **De API** draait met de secret key, maar elke lees- en schrijfactie gaat door dezelfde regels voor de eigenaar van het token (`work_api_*` en `p_actor`). `p_actor` doet niets voor een gewone ingelogde gebruiker.
- **Nieuwe accounts** krijgen de rol `external`: alleen Work, geen toegang tot het Nordavo portaal. Een account met inlog via Google van iemand die niet is uitgenodigd ziet dus niets.

De acceptatiecriteria van fase 1 staan als test in [supabase/tests/work_rls.test.sql](../supabase/tests/work_rls.test.sql): de reviewflow van Floris en Judith, een freelancer in één afgeschermd project, iemand in Nordavo en KG, en een gast die via de API of een directe link niets buiten zijn projecten kan openen. Draai de test tegen een database met alle migraties, bijvoorbeeld lokaal na `supabase db reset`:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/work_rls.test.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/work_guest_isolation.test.sql
```

## Inrichten

1. **Supabase in de EU.** Maak het project aan in een EU regio (Frankfurt, `eu-central-1`) op een account van Nordavo, en host de app ook in de EU (bij Render de regio Frankfurt). Code in de repository van Nordavo.
2. **Migratie** `20261029000000_work.sql` uitvoeren (`supabase db push`). Die maakt ook de bucket `work` aan.
3. **Omgevingsvariabelen:** `SUPABASE_SECRET_KEY` (uitnodigen, inloglinks, API, meldingen), `RESEND_API_KEY` en `MAIL_FROM` (alle mails), `NEXT_PUBLIC_SITE_URL`, `CRON_SECRET` (het uurlijkse vangnet voor meldingen). Voor de import: `CLICKUP_API_TOKEN` en eventueel `CLICKUP_IMPORT_MAP`.
4. **Supabase Auth:**
   - Zet onder Authentication > Sign In / Providers **Google** aan (client id en secret uit Google Cloud, met als redirect URI de callback die Supabase toont).
   - Zet **Allow new users to sign up** uit. Uitnodigingen maken het account zelf aan; daarna werken Google en de inloglink voor dat adres.
   - Voeg onder URL Configuration `https://<domein>/auth/callback` en `https://<domein>/auth/confirm` toe aan de Redirect URLs.
   - Alleen als Resend nog niet is ingesteld valt de inloglink terug op Supabase's eigen mail. Zet dan het template *Magic Link* op `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/work`.
   - Zet eventueel *Email OTP Expiration* (Providers > Email) op 86400, zodat de inloglink in de uitnodigingsmail een dag werkt in plaats van een uur.
5. **Workspaces:** log in als portaalbeheerder, open `/work`, maak **Nordavo** en **KG** aan en nodig de anderen uit via Manage (Floris en Judith als member bij Nordavo, Sabine bij KG).
6. **Geplande jobs:** [.github/workflows/work-jobs.yml](../.github/workflows/work-jobs.yml). `work-daily` om 07:00 (deadlines morgen en verlopen, gasten van wie de toegang binnen 3 dagen afloopt, verlopen toegang in het log, dagelijks overzicht per mail, prullenbak ouder dan 30 dagen legen). `work-notify` elk uur als vangnet voor directe mails; dat roept alleen de draaiende app aan via `POST /api/jobs/work-notify`.

## Meldingen

Mails gaan via Resend. Een wijziging zet een melding klaar in `work_notifications`; de app verstuurt directe meldingen meteen na de wijziging, de job vangt op wat bleef liggen.

| Melding | Standaard |
| --- | --- |
| Taak naar Review (naar de reviewer) | direct |
| Vermelding in een opmerking | direct |
| Taak aan je toegewezen | dagelijks overzicht |
| Nieuwe opmerking op je taak | dagelijks overzicht |
| Taak teruggezet door de reviewer | dagelijks overzicht |
| Deadline morgen of verlopen | dagelijks overzicht |
| Toegevoegd aan een project, of toegang vervalt binnenkort | dagelijks overzicht |

Iedereen kiest per soort zelf: direct, in het dagelijkse overzicht, of uit (Settings). Een mail noemt de taak, het project en wie wat deed, met een link. De tekst van opmerkingen en bijlagen staat er bewust nooit in, omdat die kandidaatgegevens kunnen bevatten. Wie de taak niet meer mag openen, krijgt er ook geen mail meer over.

"Deadline morgen" rekent met de tijdzone van de ontvanger. Deadlines staan in UTC in de database en worden getoond in de tijdzone uit Settings.

## API en Claude

Maak een token aan onder Settings (lezen, of lezen en schrijven; `wrk_...`). Het token werkt in elke workspace waar je in zit, met precies jouw rechten.

REST, met `Authorization: Bearer wrk_...`:

| Methode | Pad | Wat |
| --- | --- | --- |
| GET | `/api/work/v1/me` | Wie ben ik, mijn workspaces en rollen |
| GET | `/api/work/v1/projects?workspace=` | Projecten die ik mag zien |
| GET | `/api/work/v1/tasks?assignee=me&status=&project=&reviewer=me` | Taken |
| POST | `/api/work/v1/tasks` | Taak maken (`project_id`, `title`, en optioneel de rest) |
| GET | `/api/work/v1/tasks/<id>` | Taak met subtaken, opmerkingen en bestanden |
| PATCH | `/api/work/v1/tasks/<id>` | Velden wijzigen, `assignee_ids` vervangt de eigenaren |
| POST | `/api/work/v1/tasks/<id>/status` | `{ "status": "review" }`, terugzetten met `comment` |
| GET/POST | `/api/work/v1/tasks/<id>/comments` | Opmerkingen lezen en plaatsen |

`GET /api/work/v1` geeft dezelfde lijst. Deadlines zijn ISO 8601 in UTC.

Claude Code via MCP:

```bash
claude mcp add --transport http work https://<domein>/api/work/mcp --header "Authorization: Bearer wrk_..."
```

Tools: `whoami`, `list_projects`, `list_tasks`, `get_task`, en met een schrijftoken `create_task`, `update_task`, `set_status`, `add_comment`.

De MCP van het portaal (`/api/mcp`, [mcp.md](mcp.md)) kan sinds ronde twee ook een workspace of project kiezen (`list_work_projects`, `project_id` bij `create_task`, `update_task` en `list_tasks`), taken volledig aanpassen en reacties plaatsen. Zonder project en zonder record komt een taak in de inbox van de eigenaar van het token.

## Migratie uit ClickUp

Eenmalig, met de job `clickup-import`. Die neemt alle open taken en taken op review mee, met omschrijving, subtaken, opmerkingen en bijlagen. Afgeronde taken blijven in ClickUp.

1. Maak eerst de workspaces aan en laat iedereen de uitnodiging accepteren: eigenaren, makers en schrijvers van opmerkingen worden op e-mailadres gekoppeld. Wie niet gevonden wordt, staat met naam in de tekst.
2. Zet `CLICKUP_API_TOKEN` (ClickUp > Settings > Apps > API Token). Een ClickUp workspace wordt gekoppeld aan de Work workspace met dezelfde naam; wijkt die af, zet dan `CLICKUP_IMPORT_MAP`, bijvoorbeeld `{"9012345":"nordavo","9012346":"kg"}`.
3. Proef eerst: `npm run job -- clickup-import --dry-run=true` (telt alleen).
4. Importeer: `npm run job -- clickup-import`. Elke ClickUp lijst wordt een project (open; met `--private=true` afgeschermd). Opnieuw draaien slaat over wat al is geïmporteerd.

Overgang: twee weken parallel draaien, daarna ClickUp alleen nog lezen. Nieuwe taken vanaf de importdag in Work.

## Privacy, backups en export

- Bijlagen alleen via links die 60 seconden werken, voor wie het project mag openen.
- **Export** per workspace als JSON (alles: projecten, taken, eigenaren, opmerkingen, bijlagen als metadata, activiteit, toegangslog) of CSV (één regel per taak), onder Manage. Alleen voor admins.
- **Toegangslog**: wie wanneer werd uitgenodigd, toegang kreeg, verloor of deactiveerde, en wanneer toegang vanzelf verliep.
- **Backups**: Supabase maakt op een betaald plan dagelijks een backup van de database (Pro: 7 dagen bewaard; met Point in Time Recovery fijner). Bestanden in Storage zitten daar **niet** in. Zet daarvoor een dagelijkse kopie van de bucket `work` naar een tweede opslag in de EU op (bijvoorbeeld met `rclone` via de S3 koppeling van Supabase Storage). Dat staat nog niet in deze repository.

## Status per fase

Fase 1 is gebouwd: workspaces, rollen met gasten, open en afgeschermde projecten, taken met subtaken, statussen met review, opmerkingen, bijlagen, Mijn overzicht, projectweergave, mailmeldingen, inloggen met Google of mail, uitnodigen en de ClickUp import.

Van fase 2 is ook al gebouwd: toegang met einddatum, quick log, dupliceren, dagelijks overzicht, meldingsinstellingen, zoeken, API (REST en MCP) en export. Mobiel werkt met een tabbalk en menu zoals de rest van het portaal.

Nog niet: meldingen in Slack, de dagelijkse kopie van bestanden (zie hierboven) en het alleen-lezen zetten van ClickUp na de overgang (een instelling in ClickUp zelf).

## Inloggen met een link, tijdzones en portaaltaken

Sinds de migratie `20261108050000_custom_fields_and_extras.sql` (details in [recruitment-extras.md](recruitment-extras.md)):

- **Inloglink alleen voor gasten.** Een inloglink per mail werkt alleen voor accounts met portaalrol `external` (iedereen die alleen Work heeft). Een gast krijgt in de uitnodigingsmail een knop *Sign in and accept* die meteen inlogt en de uitnodiging opent; later vraagt hij een nieuwe link aan op `/work/sign-in` of `/login`. Teamleden en klanten krijgen geen link: zij loggen in met wachtwoord of passkey (en hun authenticator app). `/auth/confirm` logt een link sessie van een teamlid of klant direct weer uit. Inloggen met Google blijft voor iedereen werken zoals hiervoor.
- **Tijdzones.** Settings biedt alle IANA zones (`Intl.supportedValuesOf('timeZone')`), met *Popular* bovenaan, per regio gegroepeerd en met een zoekveld. De server accepteert alleen zones van die lijst; de database controleert ook dat Postgres de zone kent.
- **Portal tasks.** Dit tabblad is weg: de taken van het portaal zijn nu gewone Work taken (zie hieronder).

## Taken en Work samengevoegd (feedback Julius)

Er is nog maar één takenlijst: Work. De module Tasks van het portaal (`/dashboard/tasks`) is weg; oude links sturen door naar `/work`. Migratie `20261110000000_work_records.sql` zette elke portaaltaak om naar een Work taak (`external_source = 'portal_tasks'`, een deadline werd 17:00 Amsterdamse tijd op die dag) en zette `public.tasks` als archief in `archive.tasks`. Migratie `20261110020000_work_record_tasks.sql` voegt de functies toe die het portaal daarnaast nodig heeft.

### Taken op een record

- Een Work taak kan hangen aan een klant, lead (bedrijf), vacature, kandidaat, sollicitatie of plaatsing (`public.work_task_links`, één record per taak).
- **Op de taakpagina** ziet een teamlid met de module van dat record het record (met link), en bij een lead of klant de primaire contactpersoon: naam, functie, mailadres, telefoon en LinkedIn (bij een lead `contacts.is_primary`, bij een klant `client_contacts.is_primary`; de LinkedIn van een klantcontact vul je in op de klantpagina, blok Contacts, en staat in `client_contacts.linkedin_url`). Met *Change or remove the record* kies je een ander record (zoeken per soort record) of haal je de koppeling weg (`work_set_task_link`). Een taak zonder record krijgt daar *Link a record*.
- **Een nieuwe taak** in een project kan meteen een record krijgen (`work_create_record_task` met dat project).
- **Detailpagina's** (klant, lead, vacature, kandidaat, plaatsing): het blok *Tasks* toont de Work taken van dat record, open eerst op deadline en daarna de laatst afgeronde. Snel toevoegen maakt een Work taak in het afgeschermde project *Portal records* van de workspace Nordavo; een deadline als dag wordt 17:00 in jouw tijdzone. Afvinken zet de taak op Done als jij eigenaar, reviewer of admin bent, anders gaat hij naar Review bij de reviewer. Snel toevoegen kent meerdere eigenaren (vinkjes); jij staat bovenaan en bent standaard aangevinkt. Bij een lead of klant staat de primaire contactpersoon in elke open taak. De titel linkt naar de taak in Work.
- **Activiteit** van een record toont ook het log van de gekoppelde Work taken, en de oude regels van portaaltaken van voor de overgang (ook een oude prioriteit, nu met Urgent erbij).
- **Een record verwijderen** verwijdert ook zijn Work taken (trigger per tabel).
- **Zoeken** (Ctrl K of / in het portaal en in Work) vindt ook Work taken (`work_search`, binnen wat je mag zien). Zie *Sneltoetsen en zoeken*.

### Doorzoekbare keuzelijsten

Elke keuzelijst die lang kan worden (klanten, bedrijven, contacten, kandidaten, vacatures, projecten, skills) is een zoekveld (`src/components/ui/search-select.tsx`): typ een deel van de naam en kies. Zo werken onder meer het klantfilter van Placements, de vacature bij een plaatsing, een interview en het rapport, de klant bij een rol of uitnodiging in Instellingen, de vacature in de talentpool, het skillfilter van Candidates, de contactpersoon bij een activiteit, een suppression en een meeting, het projectfilter van Work, het project bij uitnodigen in Work en bij *Log finished work*, en de vacature bij een job of een prompt vergelijken. Korte vaste lijsten (status, prioriteit, rol, het team) blijven gewone keuzelijsten; een filter in Work met meer dan 12 keuzes wordt vanzelf een zoekveld.

### Dashboard en plaatsingen

- *My tasks* op `/dashboard`: jouw open Work taken (waar je eigenaar van bent, alle workspaces), op deadline, met het record als chip. *Open Work* gaat naar `/work`.
- Een nieuwe plaatsing maakt twee Work taken op de plaatsing: *Client check-in* (volgende check-in) en *Guarantee period review* (5 dagen voor het einde van de garantie, hoge prioriteit), met de maker als eigenaar en reviewer.
- Een check-in vastleggen sluit de open check-in taken van die plaatsing met een deadline tot een week na de check-in (`work_close_record_tasks`). Dat mag ieder teamlid met de module Recruitment, ook als iemand anders reviewer is: het is de automatische opvolging, geen goedkeuring van werk. De volgende check-in plannen kan een nieuwe check-in taak maken.

### Prioriteit, groepering en bord

- Elke prioriteit heeft een vaste kleur, overal hetzelfde (`priorityStyles` in `src/lib/sales/labels.ts`): Urgent rood, High oranje, Normal blauw, Low grijs. Als chip in de filters, als chip en linkerrand in lijsten, op kaarten van het bord, op de taakpagina en in het takenblok van een record.
- Groepering op deadline in de tijdzone van de kijker (`src/lib/work/grouping.ts`): Overdue (deadline voorbij), Today, This week (tot en met zondag), Later, No date.
- **Bord** op My overview en de projectpagina: een kolom per status (To do, In progress, Review, Done; Cancelled alleen als er zulke taken zijn). Een kaart naar een andere kolom slepen zet de status via `work_set_status`, dus met de reviewregels: Done alleen door een eigenaar (niet vanuit Review), de reviewer of een admin, Review alleen met een reviewer, terug van Review of Done alleen met een opmerking (op de taakpagina). Weigert de database, dan springt de kaart terug en staat de melding erboven. Met de muis via het greepje, op een telefoon lang drukken, met het toetsenbord spatie en de pijltjes.

### Gasten zien geen portaaldata

Gasten en freelancers in Work zien nooit welke klant, kandidaat of lead achter een taak zit:

- `work_task_links` is in de database alleen leesbaar voor teamleden met de module van dat record (RLS); gasten lezen nul rijen.
- De interface laadt het record en de contactpersoon alleen voor teamleden met die module (`src/lib/work/records.ts`) en leest daarbij als de ingelogde gebruiker, nooit met de secret key.
- De REST API en MCP van Work (`/api/work/v1`, `/api/work/mcp`) lezen `work_task_links` niet. Alleen de MCP van het portaal (`/api/mcp`, alleen teamleden) toont het record, beperkt tot de modules van de eigenaar van het token.
- De test `work_guest_isolation.test.sql` controleert dit, en ook dat `work_close_record_tasks` en `work_api_record_tasks` gasten en teamleden zonder de module weigeren.

## Planning: type, labels, startdatum en schatting (feedback Julius)

Julius wilde de functies van het takenoverzicht van Jorn (Athmium) ook in Work. Overgenomen uit Athmium, aangepast aan de rechten, de reviewregels en het offline werken van Work:

| Onderdeel | Waar | Wat het doet |
| --- | --- | --- |
| Type | Taakpagina, chip met icoon in lijst, bord en kalender | Soort werk: Call, Schedule meeting, Discuss, Teams meeting, Brainstorm, Programming, Design, Writing, Email, Research, Check work, Admin. Zo pak je bijvoorbeeld alle calls tegelijk op |
| Labels | Taakpagina (Enter of komma voegt toe, met suggesties), chips in lijst en bord | Vrije labels, hoogstens 20 per taak van elk hoogstens 40 tekens. Dubbel (ook met andere hoofdletters) en leeg wordt weggelaten |
| Startdatum | Taakpagina | Een kalenderdag (zonder tijdzone). Samen met de deadline de balk op de tijdlijn |
| Schatting | Taakpagina | `2h`, `30m`, `1h30`, `1:30` of `1.5` (uren). Een taak met maar één datum krijgt op de tijdlijn het andere eind uit de schatting (8 uur per werkdag, weekend overgeslagen), gestippeld |
| Filters | My overview en projectpagina | *Type* (ook *No type*) en *Label* naast de bestaande filters, in de URL (`?type=call&label=sales`) |
| Kalender | `?view=calendar` | Maand of week. Een taak staat op zijn deadline, en met startdatum op elke dag van start tot deadline. Slepen naar een andere dag verplaatst de deadline (zelfde tijd van de dag in jouw tijdzone) en de startdatum schuift mee. Onder de kalender de taken zonder datum: sleep er een op een dag voor een deadline om 17:00, of sleep een taak erheen om de datums weg te halen |
| Tijdlijn | `?view=timeline` | Balken van startdatum tot deadline, in banen per project of per eigenaar, 2 weken, 6 weken of een kwartaal. Een balk slepen verplaatst beide datums, de randen slepen (muis) wijzigt de startdatum of de deadline. Per baan het aantal taken en de geschatte tijd |

- **Rechten:** alles gaat via `work_update_task`, dus wie de taak mag wijzigen mag ook plannen; gasten alleen binnen hun projecten. De velden staan in het activiteitenlog en `work_duplicate_task` neemt ze mee. Migratie [20261118000000_work_planning.sql](../supabase/migrations/20261118000000_work_planning.sql), test [work_planning.test.sql](../supabase/tests/work_planning.test.sql).
- **Offline:** slepen in kalender en tijdlijn gaat door de outbox (`task.update` met `due_at`, `start_on`), dus werkt ook zonder verbinding. Het formulier op de taakpagina wacht op een verbinding, zoals daarvoor.
- **API en MCP:** `task_type`, `labels`, `start_on` (YYYY-MM-DD) en `estimate_minutes` staan in elke taak, en zijn te zetten bij `POST /tasks`, `PATCH /tasks/<id>` en de MCP tools `create_task` en `update_task` (labels vervangt de lijst).
- **Code:** dagen en de balk in `src/lib/work/days.ts`, de weergaven in `src/components/work/task-calendar.tsx` en `task-timeline.tsx`, unit tests in `tests/work-planning.test.ts`, browsertests in `tests/e2e/planning.spec.ts`.

Nog niet overgenomen uit Athmium: werkdrukweergave, checklist (Work heeft subtaken), sprints, tijdregistratie, sneltoetsen, meerdere taken tegelijk selecteren en het zijpaneel.

## Terugkerende taken (feedback Julius)

Een taak kan terugkomen: elke dag, elke werkdag, elke week of elke maand, met een interval (elke 2 weken). Instellen op de taakpagina bij de details (*Repeats* en *Every*), of via Claude (`recurrence` en `recurrence_every` bij `create_task` en `update_task`, ook in de Work API).

- **Regel:** hangt aan de deadline, die dus verplicht is. Wekelijks herhaalt op de weekdag van de deadline, maandelijks op de dag van de maand (de 31e valt in een kortere maand terug op de laatste dag en komt daarna weer terug). Het kloktijdstip blijft gelijk door zomer- en wintertijd, in de tijdzone van de eigenaar.
- **Afronden:** zodra de taak op Done gaat (afvinken, bord, reviewer die goedkeurt, API) maakt de database meteen de volgende: zelfde titel, omschrijving, prioriteit, eigenaren, reviewer, type, labels, schatting, project en gekoppeld record, status To do. De nieuwe deadline is de eerste keer na het moment van afronden, dus een taak die drie weken te laat wordt afgerond laat geen stapel verlopen kopieën achter. De afgeronde taak wijst naar de volgende (`recurrence_next_id`): heropenen en opnieuw afronden maakt geen tweede kopie. Subtaken worden niet meegekopieerd.
- **Stoppen:** *Does not repeat* kiezen (of `recurrence: null`). Alleen een taak, geen subtaak, kan terugkomen.
- **Code:** migratie [20261124600000_work_recurring.sql](../supabase/migrations/20261124600000_work_recurring.sql) (kolommen, `work_private.next_due`, trigger `work_tasks_spawn_next`, `work_update_task`), helper `src/lib/work/recurrence.ts`, tests `tests/work-recurrence.test.ts` en [work_recurring.test.sql](../supabase/tests/work_recurring.test.sql).

## Taakpagina: direct bewerken en archiveren (feedback Julius)

- Klik op de titel en typ; Enter of ergens anders klikken slaat op, Esc annuleert. Klik op de omschrijving om te bewerken (links blijven werken); als de focus het formulier verlaat wordt het opgeslagen. De knop *Edit title and description* blijft.
- *Archive* vraagt de bevestiging op de pagina zelf in plaats van met de browserdialoog. Die kon buiten beeld blijven (geïnstalleerde app, zijpaneel) waardoor de pagina leek vast te lopen.

## Meetings (feedback Julius)

Punten voor een overleg stonden verspreid over chat, notities en losse taken. Meetings is één plek: een **agenda per terugkerend overleg** (een weekoverleg met Floris, een teamoverleg, een los gesprek), elk met eigen punten en eigen zichtbaarheid. Migratie [20261125300000_work_meetings.sql](../supabase/migrations/20261125300000_work_meetings.sql), test [work_meetings.test.sql](../supabase/tests/work_meetings.test.sql). Geen kalenderkoppeling.

| Onderdeel | Wat |
| --- | --- |
| Meeting | Hoort bij een workspace (ook een privé workspace, niet de inbox). Naam, zichtbaarheid, wie het maakte. Starten kan elke admin en member van de workspace, geen gast. Aanpassen en afsluiten kan de maker, en bij een meeting voor de hele workspace ook een admin van de workspace (`/work/meetings/<id>/settings`) |
| Zichtbaarheid | **Whole workspace**: elke admin en member van de workspace. **Only people I pick**: alleen de maker en de gekozen mensen. Een andere admin van de workspace ziet zo'n meeting niet (zichtbaarheid volgt de uitnodiging, niet de rol). Iedereen moet actief lid van de workspace zijn; wie de workspace verlaat, raakt de meeting kwijt. In een privé workspace gaat het alleen over de eigenaar en wie de eigenaar uitnodigde. Een gast ziet alleen een meeting waarvoor hij gekozen is |
| Ronde (session) | Elke meeting heeft één open ronde: dat is de agenda. Afsluiten sluit de ronde en opent een nieuwe. Eerdere rondes blijven leesbaar onder *Earlier meetings* |
| Punt | Titel, optionele notitie, wie het inbracht, aangemaakt op, bron (portal of Claude), status, besluit of notitie (met naam en tijd van wie het vastlegde), de taak waar het naar linkt en hoe vaak het al doorschoof |
| Status | `open`, `discussed`, `dropped` (geschrapt) en `forwarded` (doorgeschoven, door het systeem gezet bij afsluiten, met een verwijzing naar het punt in de volgende ronde). Iedereen in de meeting kan een punt afvinken, schrappen, heropenen en een besluit vastleggen; de tekst van een punt wijzigt wie het inbracht of de beheerder van de meeting. Een afgesloten ronde is alleen lezen |
| Snel dumpen | Bovenaan de meeting een invoerveld: typen, Enter. Werkt op de telefoon en offline (zie hieronder). Claude kan het ook via de MCP (`add_agenda_item`) |
| Make task | Per punt: kies eigenaar (iemand uit de meeting), deadline, prioriteit en eventueel een andere titel. Er komt een gewone Work taak in de **inbox van die persoon** (een inbox is alleen van de eigenaar, dus bij een taak voor een ander is de eigenaar ook de reviewer), met de notitie, het besluit en de naam van de meeting in de omschrijving, en een melding *assigned*. Het punt linkt naar de taak en telt als besproken. Voor jezelf gaat het via `work_create_task`; een taak voor een ander schrijft `work_agenda_item_to_task` zelf weg in zijn inbox, omdat `work_create_task` alleen in een project werkt dat de maker kan openen. De functie accepteert ook een project (`p_project`, alleen als maker en eigenaar het kunnen openen); de interface biedt dat nog niet aan |
| Close meeting | Sluit de ronde en zet alle punten die nog `open` zijn door naar een nieuwe ronde van dezelfde meeting: het oude punt wordt `forwarded` met een verwijzing, het nieuwe punt houdt maker, bron en eerste datum en telt `carried_count` + 1 (*Moved on 2 times*). Besproken en geschrapte punten blijven in de oude ronde met hun besluit en taak |

### Rechten

Zoals de rest van Work: lezen via RLS (regels één keer in `work_private.can_view_meeting` en `can_manage_meeting`), schrijven alleen via security definer functies (`work_create_meeting`, `work_update_meeting`, `work_add_agenda_item`, `work_update_agenda_item`, `work_agenda_item_to_task`, `work_close_meeting`), de API met `p_actor`. Ingelogde gebruikers hebben geen insert, update of delete op de tabellen. De secret key leest met `work_api_can_view_meeting` en `work_api_visible_meetings` voor de eigenaar van het token. De bron `claude` telt alleen voor de secret key; een ingelogde gebruiker is altijd `portal`.

### Offline

Een punt toevoegen gaat door dezelfde outbox als een taak (`agenda.add`, `src/lib/offline/agenda-changes.ts`): het punt krijgt zijn id op het apparaat (idempotent), staat onder het invoerveld als *Waiting to be sent* en komt één keer op de server, met het moment waarop het geschreven is (`p_at`). Wijzigen, een taak maken en afsluiten hebben een verbinding nodig.

### Claude

`list_agenda` (de meetings die de eigenaar van het token mag zien, of de agenda van één meeting) en `add_agenda_item`. Zie [mcp.md](mcp.md). Schrijven volgt de rechten per module: module Work, soort `write`.

### Bewust niet

Geen kalenderkoppeling, geen herhaling met datums, geen mail naar deelnemers bij een nieuw punt, geen verwijderen van een punt (schrappen kan), geen eigen meeting-rechten per persoon buiten de lijst van gekozen mensen. Een taak maken kan alleen in de inbox; een meeting verplaatsen naar een andere workspace kan niet.

## Offline

Work werkt ook zonder verbinding, bijvoorbeeld in de trein. Dit is gebouwd voor de telefoon (de app op het beginscherm), maar werkt in elke browser na het eerste bezoek.

### Wat kan zonder verbinding

| Kan offline | Wacht op een verbinding |
| --- | --- |
| Mijn taken, het bord en Quick log openen (de laatste kopie) | Opmerkingen, bestanden, eigenaren, taken verplaatsen tussen projecten |
| Een taak toevoegen (de regel "Add a task") | Het formulier op de taakpagina |
| Een punt op een meeting agenda zetten (zie *Meetings*) | Een punt wijzigen, een taak maken van een punt, de meeting afsluiten |
| Starten, terug naar To do, naar review, klaar (actiemenu en bord) | Alle andere onderdelen van het portaal: die tonen de laatste kopie, alleen lezen |
| Prioriteit wijzigen | |

### Hoe het werkt

| Onderdeel | Waar | Wat het doet |
| --- | --- | --- |
| Service worker | `public/sw.js` | Build bestanden en iconen eerst uit de cache. App pagina's altijd vers als er verbinding is; de laatste goede kopie (nooit een redirect naar inloggen, een fout of iets wat geen HTML is) wordt bewaard met de header `x-nordavo-cached-at` en getoond zonder verbinding. Een `warm` bericht bewaart de hoofdpagina's en hun build bestanden vooraf, hoogstens één keer per 5 minuten per pagina; `clear` wist de paginacache. Oude cacheversies gaan weg bij activate |
| Lokale database | `src/lib/offline/db.ts` | IndexedDB `nordavo-offline` met `records` (laatste kopie per `task:<id>`), `meta` (aantal en tijdstip per soort, geweigerde wijzigingen), `outbox` (wachtende wijzigingen in volgorde) en `dirty` (lokaal gewijzigd, nog niet bevestigd) |
| Overlay | `src/lib/offline/overlay.ts`, `useOfflineTasks` | Lijsten en het bord leggen de dirty taken over de serverlijst; taken die hier gemaakt zijn verschijnen meteen, op de plek waar ze horen |
| Versturen | `src/lib/offline/sync.ts` | Elke wijziging gaat via de outbox, die meteen in volgorde wordt verstuurd. Offline, geen antwoord binnen 30 seconden of oudere wijzigingen die nog wachten: de wijziging wacht. Opnieuw bij het `online` event en elke 20 seconden. Geweigerd door de server: uit de outbox en gemeld. Na bevestiging blijft een taak gemarkeerd tot de lijst van de server de wijziging toont (hoogstens 12 seconden), zodat de pagina niet terugflitst |
| Server | `src/app/work/sync-actions.ts` | Dezelfde controles en `work_*` functies als online, dus validatie, rechten, het activiteitenlog en meldingen blijven werken. Een update stuurt alleen de gewijzigde velden: wijzigingen aan andere velden van elders blijven staan, bij hetzelfde veld wint de laatste |
| Database | `20261117000000_work_offline.sql` | `work_create_task` neemt het id dat het apparaat koos (`p_id`, idempotent: twee keer versturen geeft één taak). `work_create_task` en `work_set_status` nemen het tijdstip van de offline actie (`p_at`): geldig als het niet in de toekomst ligt en hoogstens 14 dagen oud is, anders geldt nu |
| Indicator | Bovenbalk en menu | Groen vinkje (Synced), spinner (Syncing), Offline met het aantal wachtende wijzigingen, rood voor geweigerde wijzigingen. Tikken toont wat dit apparaat bewaart, welke pagina's offline openen en wat een verbinding nodig heeft |
| Uitloggen | `PwaSupport` | Wist IndexedDB en de paginacache, na een waarschuwing als er nog wijzigingen wachten |

Bij terugkeer naar de app (focus) wordt alleen ververst wat ouder is dan 30 seconden: een geïnstalleerde app krijgt bij elke wissel een focus event.

### Testen

```bash
npm run e2e:build
npm run e2e
```

`tests/e2e/offline.spec.ts` logt in op een productiebuild, wacht tot de service worker de hoofdpagina's heeft bewaard, gaat offline, herlaadt (de pagina opent van het apparaat), maakt een taak en wijzigt taken, gaat weer online en controleert dat alles op de server staat en de indicator "Synced" toont. De database regels staan in `supabase/tests/work_offline.test.sql`.

## Sneltoetsen, snel invoeren en zoeken (feedback Julius)

Werkt in het hele portaal (`/dashboard`) en in Work, ook in het smalle zijpaneel (Sidepad), maar nooit terwijl je in een veld typt of als er een ander venster open is. `?` toont de lijst (`src/lib/shortcuts.ts`, `src/components/shortcuts/portal-shortcuts.tsx`).

| Toets | Wat |
| --- | --- |
| `q` | Snel een taak toevoegen: een klein venster, titel typen en Enter (opgeslagen en dicht). Optioneel datum (17:00 in jouw tijdzone), project (standaard het project van de pagina waar je bent, anders je inbox) en eigenaar (standaard jij). Esc sluit zonder op te slaan. Gaat via de offline outbox, dus werkt ook zonder verbinding |
| `/` of Ctrl/⌘ K | Zoeken |
| `g` en een letter | Naar een scherm: `t` My tasks, `r` To review, `i` inbox, `d` overzicht, `l` leads, `o` contacten, `p` pipeline, `m` meetings, `c` klanten, `v` vacatures, `k` kandidaten, `n` Content, `s` instellingen. Gasten van Work alleen de Work schermen |
| `j` / `k` (of pijltjes zodra er een taak gekozen is) | Volgende of vorige taak in een lijst |
| `e` | Gekozen taak bewerken (op de taakpagina: titel en omschrijving) |
| `c` of Enter | Gekozen taak afvinken (op de taakpagina: deze taak). Mag je hem niet afronden, dan gaat hij naar Review |
| `x` | Gekozen taak selecteren om in bulk af te vinken (projectlijst) |
| `?` | Alle sneltoetsen |

- **Afvinken in lijsten:** elke taakrij heeft een rond vinkje (één klik). Het vinkje gaat door de offline outbox (`task.status` met `fallbackReview`): de taak is meteen afgevinkt en weg, de server hoort het daarna. Mag je de taak niet afronden, dan gaat hij naar Review en een melding zegt dat. Eerder wachtte het vinkje op een serveractie die de hele layout opnieuw opbouwde: dat duurde seconden en het vinkje sprong in de tussentijd terug. In de lijst van een project kies je met de vierkante vakjes (met de muis pas zichtbaar als je over de rij gaat, daarna blijven ze staan) meerdere taken en vink je ze samen af (*Mark as done* in de balk onderaan, `completeTasksAction`), met per taak dezelfde regels.
- **Taakpagina:** een eigenaar ziet *Mark as done* en *Send to review* naast elkaar.
- **Nieuwe taak:** de omschrijving is leeg (geen sjabloon meer), jij bent standaard eigenaar en staat bovenaan. Markdown (vet, cursief, lijsten, ook genest, checklists `- [ ]`, links) wordt getoond op de taakpagina; met *Preview* zie je het al tijdens het typen. HTML in de tekst wordt nooit uitgevoerd.
- **Zoeken** vindt ook pagina's (menu en Work, ook op Nederlandse woorden als "vacatures") en is tolerant voor typefouten: `portal_search` (migratie `20261123010000_portal_search.sql`, pg_trgm) zoekt in leads, contactpersonen van leads en klanten, klanten, vacatures (ook op klantnaam) en kandidaten, als de ingelogde gebruiker (RLS). Zonder die migratie valt het terug op de oude zoekopdracht.
- **Zoekbare keuzelijsten** openen met de gekozen waarde in beeld en gemarkeerd.
- **Linkermenu:** elke groep is in en uit te klappen, ook die waar je nu bent (een stip toont dan waar je zit).
