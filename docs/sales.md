# Sales CRM

Dit document beschrijft het sales CRM van het portaal (feedback Julius, "leads, outreach en pipeline"): wie wat doet, welke statussen er zijn, hoe de pipeline loopt, wat er in Activities komt, welke regels de database afdwingt en wat Claude doet. Voor de oudere GTM jobs (signalen, kwalificatie, verrijking) zie [gtm.md](./gtm.md); voor de MCP server zie [mcp.md](./mcp.md); voor de geplande taken van Claude zie [claude-jobs.md](./claude-jobs.md).

## In het kort

- **Het bedrijf is de eenheid.** Bellen, mailen en LinkedIn hangen aan hetzelfde bedrijf. Een bedrijf heeft een leadstatus zolang het benaderd wordt en een pipelinefase zodra het interesse toont.
- **Alles wat er gebeurt staat in Activities** (`public.activities`): elk contactmoment, elke reply, elke meeting, elke wijziging van een veld, met wie het deed en waar het vandaan kwam. De tijdlijn, de wachtrijen, het bord, de meetings en het rapport lezen allemaal hieruit.
- **Eén schrijfpad.** Wijzigingen aan bedrijven en contacten gaan door `sales_update()` (tabel, bord, MCP en import). Alleen toegestane kolommen, elke wijziging gelogd.
- **Sequences vervangen Campagnes.** Een sequence is een reeks stappen over mail, LinkedIn en bellen. Claude schrijft concepten, Julius keurt goed; alleen goedgekeurde tekst wordt gebruikt.
- **Claude werkt via de MCP** met de rechten van de eigenaar van het token. Wat Claude doet staat in Activities met bron `claude`, en elke geplande taak staat op de Jobs pagina.

## Rollen

| Rol | Wat | Hoe |
| --- | --- | --- |
| Admin | Alles, ook bellers beheren en bellijsten openzetten voor bellers | `profiles.role = 'admin'` |
| Teamlid met de module Sales | Leads, contacten, pipeline, sequences, partners, meetings, rapport | `profiles.role = 'member'` en `sales` in `modules` (Instellingen, Gebruikers) |
| Externe beller | Alleen de eigen bellijst, het belscherm en het eigen overzicht, met authenticator app | `profiles.role = 'caller'` plus een actieve rij in `callers`. Gepauzeerd of gestopt is meteen geen toegang meer |
| Claude | Alles wat de eigenaar van het token mag, via de MCP | Persoonlijk token (`nrd_...`), lezen of lezen en schrijven |

Bellers hebben geen directe toegang tot tabellen: de app bedient ze via de functies met de secret key nadat hun wachtrij is gecontroleerd. Teamleden zonder de module Sales zien geen sales data (RLS met `has_module('sales')`).

## Leadstatus van een bedrijf

Sinds 20 november 2026 volgen de statussen de leadregels (deel 5); zie [leadregels.md](./leadregels.md) voor de automatische overgangen.

| Status | Betekenis |
| --- | --- |
| New | Net binnen, nog niet beoordeeld |
| Enrich | GO, er mist een nummer of mailadres (gaat naar Max) |
| Ready | GO met score, wacht op de start van de route |
| In outreach | Zit nu in een route: sequence, bellijst of een lopende campagne in Instantly of Seleqt. In de database heet de waarde nog `in_sequence` |
| Cooled down | Route afgelopen zonder reactie; na een week weer Ready, met een nieuw signaal meteen |
| Nee / geen interesse | Drie maanden niet benaderen (`recontact_from`), daarna Ready via liefst een ander kanaal (`declined_channel`) |
| Nu niet | Tot de datum die ze noemden (standaard drie maanden), daarna Ready met een taak om persoonlijk op te volgen |
| No go | Past niet bij de ICP, met reden |
| Do not contact | Nooit meer, ook niet bij een nieuw signaal. Alleen een admin zet het terug |

Review bestaat niet meer: bestaande Review werd New. De tabel Leads verbergt standaard No go en Do not contact (filter op Lead status). Een sequence starten zet het bedrijf op In outreach. Een geslaagd gesprek of een meeting op het belscherm doet dat ook. Na drie keer geen gehoor bij een contact gaan de andere contacten naar Enrich, en als er dan geen contact met een nummer over is gaat het bedrijf naar Enrich.

## Pipeline

De pipeline is voor warme leads: bedrijven waarmee contact is geweest en die opvolging nodig hebben. De negen fases, in deze volgorde:

1. **Contact**: contact in twee richtingen, nog geen duidelijke interesse ("stuur maar info", "bel over een maand terug").
2. **Interested**: een positieve reply (geaccepteerd) of "bereikt: geïnteresseerd" op het belscherm.
3. **Meeting planned**: een meeting in het register, een Cal.com boeking of "meeting gepland" op het belscherm.
4. **Meeting held**: de meeting is gehouden of goedgekeurd.
5. **Vacancy drafted**: de vacature is samen met de klant opgesteld, of de klant leverde er zelf een aan. Volgt vanzelf zodra er een vacature voor het bedrijf is.
6. **Agreed + starter fee paid**: met de hand, de portal ziet geen betalingen. Zet het veld **Send profiles on** (`profiles_due_on`) op drie weken later; het bord laat zien of dat gehaald wordt.
7. **Profiles sent**: er zijn kandidaten voorgesteld.
8. **Candidate interviews**: een klantgesprek met een kandidaat.
9. **Won**: de klant koos een kandidaat (een plaatsing). Het bedrijf wordt klant; de onboarding loopt verder bij Placements.

Vanuit elke fase:

- **Lost**: altijd met een reden (`companies_lost_needs_reason`).
- **Parked**: altijd met een datum om opnieuw contact op te nemen (`parked_until`, `companies_parked_needs_date`). Die datum wordt de volgende actie, zodat een klant die "nu even niet" zegt niet kwijtraakt.

Op het bord staan Lost en Parked apart naast de fases. Elke kaart en de tabel tonen de open vacatures van het bedrijf: hoeveel, welke rollen (met link) en hoe lang ze al openstaan.

In de pipeline zetten:

- Op de leadpagina met één klik: **Add at Contact** of **Add at Interested**.
- Op de pipelinepagina met **Add company**, voor één of meer bedrijven tegelijk.
- Bij een reply in Replies via het veld Pipeline stage.
- Vanzelf bij interesse: "bereikt: geïnteresseerd", een geboekte meeting of een positieve reply.

Regels:

- Fases 2 tot en met 4 komen uit Activities en Meetings, fases 5, 7, 8 en 9 uit de recruitmentdata (triggers op vacatures, sollicitaties, interviews en plaatsingen).
- De automatische regels zetten een bedrijf alleen vooruit, nooit terug. Een bedrijf op Lost of Parked komt weer binnen als er iets nieuws gebeurt.
- Handmatig kan elke fase, ook terug.
- De oude fase Intake done heet nu Vacancy drafted (migratie `20261122000000_pipeline_stages.sql`).
- OnePageCRM is vervangen door deze pipeline; de sync (S9) is weg.

### Overzicht en werken (december 2026)

De pipeline is het overzicht; bellen en opvolgen gebeurt op de **Pipeline sheet** in Calls (zie [calls.md](calls.md#pipeline-sheet)).

Boven de tabel en het bord staat een vaste filterbalk (`src/components/sales/pipeline-filters.tsx`):

- **Views**: de opgeslagen weergaves van de pipeline als tabbladen (All en elke weergave).
- **Next action**: Overdue, Today, This week, Later en No next action, op de datum van de vervolgactie. Dat is de kolom *Next action due* (standaard verborgen), uitgerekend vanaf vandaag (`dueGroup` in `src/lib/sales/pipeline-work.ts`; de week loopt van maandag tot en met zondag).
- **Stage**: per fase aan en uit, en **Close to money** (Agreed + starter fee paid, Profiles sent en Candidate interviews).
- **Owner**: iedereen, één eigenaar of geen eigenaar.
- **Vacancies**: met of zonder open vacatures.
- **Work the pipeline** opent de Pipeline sheet.

Elke knop zet een gewoon kolomfilter (dezelfde als via een kolomkop), dus het staat ook in de chips eronder en gaat mee met **Save as view**. **Clear filters** haalt alleen de filters van de balk weg.

## Contacten

- **Rol en tier**: per bedrijf één Main (de primaire contactpersoon, `is_primary`, die krijgt een sequence als er geen contact is gekozen), daarna Backup (in de database `reserve`) en de rest Extra. Een nieuw contact zonder rol wordt Main als het bedrijf er nog geen heeft, anders Backup, anders Extra; iemand Main maken (in de tabel, op de leadpagina of via Claude) zet de oude Main op Backup (trigger `contacts_roles`). Zonder tier krijgt een contact de tier van de functie (`contact_tier_for_title`: 1 CTO of head of engineering of data, 2 eigenaar of directeur, 3 recruiter of HR). De migratie `20261123310000_leads_links_roles.sql` gaf bestaande contacten (allemaal Main zonder tier) zo hun tier, en per bedrijf Main, Backup en Extra op volgorde van primair, tier en nummer; bedrijven met precies één Main bleven zoals ze waren. Claude geeft rol en tier mee bij `add_contact`, `upsert_companies` en `update_contacts`.
- **LinkedIn**: de link wordt precies bewaard zoals hij binnenkomt (hoofdletters in het pad blijven), altijd met `https://www.linkedin.com/...`, zonder `?trk=` en dergelijke (`linkedin_clean_url`, in de app `cleanLinkedinUrl`). Voor het ontdubbelen is er een aparte sleutel in kleine letters (`linkedin_key`, uniek). Een Apify link (`linkedin.com/in/ACwAA...`) geeft ook het LinkedIn member id (`linkedin_member_urn`); zo is dezelfde persoon met de Apify link en met de gewone link (`linkedin.com/in/nickphdijk`) één contact. Een contact wordt herkend op de link, het member id, het mailadres bij het bedrijf en als laatste op voor en achternaam bij het bedrijf (behalve als hun LinkedIn verschilt).
- **Kapotte Apify links**: tot november 2026 werden links in kleine letters opgeslagen; een Apify id werkt dan niet meer (1.688 van de 1.786). De hoofdletters zijn niet terug te rekenen. De migratie herstelt wat een andere tabel nog goed had (kandidaten, klantcontacten, partners); de rest herstelt zich zodra de link opnieuw binnenkomt (Apify via Claude, een import of plakken), want dezelfde link met hoofdletters vervangt de link in kleine letters. De leadpagina waarschuwt bij zo'n link, en Claude vindt ze met `list_contacts` en `linkedin_broken: true`. Er is geen tabel met de ruwe Apify antwoorden voor contacten; `signals.raw_json` bevat alleen vacatures.
- **Status**: New, Qualified, Enrich, Enriched, In outreach, Reached, Not reached, Not interested, Do not contact. Statussen gaan alleen vooruit (`shouldPromoteStatus`); Do not contact verandert nooit meer.
- **Pogingen**: elk belresultaat telt een poging. Na drie keer geen gehoor is het contact Not reached.
- **Terugbellen**: een datum (`callback_at`); het contact staat dan die dag weer in de wachtrij.
- **Toegewezen beller**: een contact kan aan één beller hangen tot een datum.
- **Route**: hoe je het contact het beste bereikt, uit een vaste lijst: Mobile, Main number, Via reception, LinkedIn of Mail. In de tabel is het een keuzelijst; plakken uit Excel zet "Bellen", "06", "Receptie" of "e-mail" om naar de juiste route.

## Lead toevoegen

- **Openingszin, red flags en algemeen nummer** zijn eigen velden bij **Add lead** en bij `add_company` en `upsert_companies` (`opening_line`, `red_flags`, `general_phone`), en te wijzigen met `update_companies`. Zet Claude ze toch in de beschrijving als "OPENING LINE: ...", "RED FLAGS: ..." of "GENERAL NUMBER: ...", dan haalt de MCP ze eruit (`extractLeadNotes`). De migratie deed dat ook voor de bestaande beschrijvingen (`sales_extract_lead_notes`), alleen waar het veld nog leeg was; de oude tekst staat als wijziging in Activities.
- **Batch van Claude.** Een bedrijf zonder website en zonder LinkedIn pagina wordt geweigerd met de reden; de andere bedrijven van dezelfde batch worden gewoon opgeslagen (vroeger viel de hele batch, zoals Finneo, TurkischGids en SRS).

## Vacatures

Vacatures zijn signalen van het type `vacature` (`public.signals`).

- **Eigen link per vacature.** Een Indeed link (`nl.indeed.com/viewjob?jk=...`) werd vroeger stil geweigerd: de MCP wilde een link met `https://`, en de sleutel tegen dubbelen liet de hele querystring weg, zodat alle Indeed vacatures dezelfde sleutel hadden en alleen de eerste bleef. Nu krijgt elke link `https://` (`cleanSourceUrl`) en houdt de sleutel het vacature id (`jk` bij Indeed, `currentJobId` bij LinkedIn, een `id` parameter elders; `vacancyUrlKey`). Dezelfde link bij een ander bedrijf is een andere vacature. Een vacature die niet opgeslagen kan worden, staat met de reden in het antwoord van de MCP (`signals_failed`). Vacatures die door de oude fout zijn samengevallen, zijn niet terug te halen; Claude voegt ze opnieuw toe bij de volgende instroom. Voor de 427 vacatures zonder link kan Claude de link alsnog zetten met `update_signals`.
- **Online sinds en dagen open.** Per vacature `posted_at` (de datum online op de vacaturesite, invulbaar via de MCP en de import), anders de dag dat we hem voor het eerst zagen. De dagen open tellen per dag in Amsterdamse tijd (`daysOnline`). Een vacature offline zetten kan met `closed` (`closed_at`); open is alles zonder `closed_at`.
- **Tekst.** `description` met de vacaturetekst (via de MCP), uit te klappen op de leadpagina en op het belscherm.
- **Waar.** Leadpagina, blok Signals: titel met link naar de vacature (site, LinkedIn, Indeed), online sinds, dagen open, tekst. Belscherm: dezelfde regel per open vacature. Tabellen Leads, Contacts en de bellijsten: kolommen *Open vacancies*, *Days open (oldest)*, *Days online (newest)*, de data online van de oudste en de nieuwste en *Vacancies (days open)* met de titels als links; sorteren en filteren kan op elke kolom.

## Dubbelen samenvoegen

- **Waarschuwing.** Een bedrijf met dezelfde naam op een ander domein (Brightcape op brightcape.nl en brightcape.com), dezelfde domeinnaam met een andere extensie, of een naam die met de andere begint, is een mogelijke dubbele (`sales_similar_companies`, met `company_name_key` en `domain_stem`). Bij **Add lead** vraagt het portaal dan een vinkje, de MCP noemt ze in `possible_duplicates`, en de leadpagina toont ze bovenaan.
- **Samenvoegen.** Op de leadpagina met **Merge**: kies de andere (een mogelijke dubbele of zoek op naam). Het bedrijf van de pagina blijft. Contacten, activities, vacatures, meetings, sequences, belstappen, vacatures uit recruitment, notities, taken, bijlagen en alles wat verder naar het andere bedrijf wijst gaat mee (elke foreign key, ook later toegevoegde, en alles met `entity_type = 'company'`). Lege velden worden aangevuld, red flags en bronnen samengevoegd, het domein van de andere blijft als alias (`alias_domains`, zodat een import hem niet opnieuw aanmaakt), en de hele oude rij staat in Activities (`merged_company`). Daarna wordt de andere verwijderd (`sales_merge_companies`). Twee contacten: **Merge** bij Contacts op de leadpagina (`sales_merge_contacts`): beide LinkedIn links blijven (link en member id), pogingen en datums nemen de hoogste, Do not contact wint, de beste rol blijft. Claude: `merge_companies` en `merge_contacts`.
- Een koppeling die na het verplaatsen dubbel zou zijn (bijvoorbeeld twee keer dezelfde sequence voor één bedrijf), vervalt; het aantal staat in het resultaat.

## Own contact (beschermde bedrijven)

Een bedrijf waar we zelf contact mee hebben (pipeline, partner, netwerk, klant) krijgt **Own contact** (`companies.own_contact`, met `own_contact_reason` en `own_contact_since`; migratie `20261124700000_leads_own_contact_edit.sql`). Dat is iets anders dan Do not contact: niemand heeft gevraagd om weg te blijven, wij beschermen de relatie.

- **Waar het uit blijft.** Een cold mailcampagne (Instantly, Seleqt), een bellijst (en de call queue), Find number en lijsten die Claude maakt. De database weigert het hard (triggers `campaign_members_own_contact` en `companies_own_contact_bucket`); het portaal en de MCP kijken eerst en slaan zulke leads over met een melding (`splitOwnContacts`, `filterOwnContactMembers` in `src/lib/sales/own-contact.ts`: Send to, `triage_leads` en `register_campaign_members`, dat ze teruggeeft onder `refused_own_contact`; replies en einde van een campagne registreren gewoon door). `is_suppressed` en dus `is_contactable` (de kandidatenviews en het contactblok op de leadpagina) tellen het ook mee.
- **Vanzelf.** Zodra een bedrijf in de pipeline komt (elke fase behalve Lost) wordt het een own contact met reden "In the pipeline"; de bestaande pipeline is bij de migratie zo gezet. Gaat het naar Lost of uit de pipeline, dan valt de automatische bescherming weer weg (zodat een verloren lead weer gebeld mag worden, zoals voorheen). Een bescherming met de hand (andere reden) blijft staan.
- **Met de hand.** Op de leadpagina **Mark as own contact** (met reden: Partner, Client, Network) en **Own contact: change** om hem uit te zetten (`sales_set_own_contact`), of via Claude met `update_companies` (`own_contact`, `own_contact_reason`). Aanzetten stopt wachtende campagnemembers, zet een bellijst-, campagne- of Find number-bucket terug naar Pipeline of Free en pauzeert sequences. Elke wijziging staat in Activities.
- **Eigenaar en zichtbaarheid.** De eigenaar is de gewone eigenaar van het bedrijf (`owner_id`). De leadpagina toont een banner met reden en eigenaar en een badge naast de naam; in de tabellen zijn de kolommen *Own contact* en *Own contact reason* te kiezen. `list_companies` geeft het veld mee en filtert met `own_contact`.

## Contacten bewerken en verwijderen

Op de leadpagina, bij elk contact: **Edit** (naam, functie, tier, rol, mail, telefoon, LinkedIn; leeg maken haalt de waarde weg; gaat door `sales_update`, dus gelogd met wie en wanneer), **Channels** en een prullenbak.

- **Kanalen per contact.** Mail, Call en LinkedIn aan of uit (`contacts.no_mail`, `no_call`, `no_linkedin`) en een markering *Left the company*, *Wrong person* of *Wrong number* (`contact_flag`), via `sales_set_contact_flags`. Uit betekent echt uit: `is_suppressed` houdt het contact buiten de mail- en bellijstkandidaten, een wachtend campagnemember stopt, en de call queue slaat het contact over (`callBlockReason`: `own_contact`, `contact_blocked`). Left en Wrong person gelden voor elk kanaal, Wrong number alleen voor bellen. Claude: `update_contacts` met `no_mail`, `no_call`, `no_linkedin`, `contact_flag`.
- **Verwijderen.** Een contact (de verwijdering staat in de timeline; was het de Main, dan wordt de beste van de rest Main) en een lead (**Delete** op de leadpagina en in de leadtabel bij een selectie). Een lead die al is benaderd (call, mail, reply of meeting), in de pipeline staat of aan een klant hangt blijft staan met een melding: zet die op No go. Contacten, signalen en de timeline van een verwijderde lead gaan mee.
- **Signalen.** Op de leadpagina bij Signals: **Edit** (titel, link, tekst, offline) en verwijderen.
- Code: `src/app/dashboard/leads/edit-actions.ts`, `src/components/leads/lead-edit-controls.tsx`. Test: `supabase/tests/leads_own_contact.test.sql`, `tests/own-contact.test.ts`.

## Snelheid

Leads (789 bedrijven) en Contacts (1.970) laadden in seconden, Contacts in meer dan 4. Oorzaken en wat er nu is:

| Oorzaak | Nu |
| --- | --- |
| De regel "alleen met de module Sales" (RLS) liep per rij: 2.000 contacten met hun bedrijf waren 4.000 keer een opzoeking in `profiles` | Eén keer per query (`(select public.has_module('sales'))`, migratie `20261123300000_leads_performance_signals.sql`) |
| Leads haalde alle activities (tot 10.000, per 1.000 na elkaar), alle contacten en alle signalen op om per bedrijf het laatste contactmoment en de aantallen te tellen | Eén functie in de database, `sales_company_facts()`, met een index op het laatste contactmoment: groeit niet mee met het aantal activities |
| Pagina's van 1.000 rijen na elkaar | De eerste pagina met het totaal, de rest tegelijk (`allParallel` in `src/lib/sales/data.ts`) |
| Terug naar de lijst laadde alles opnieuw | Terug vanaf een lead gaat via de browsergeschiedenis (`BackToListLink`): filter, sortering en scrollpositie blijven en er wordt niets geladen. Een pagina die je de laatste 30 seconden zag, komt uit de cache van de browser (`experimental.staleTimes.dynamic` in `next.config.ts`). Filteren, sorteren en zoeken gebeurt al in de browser en alleen de zichtbare rijen worden getekend |

Let op: de extra kolommen van round 4 (`attachFlow` in `src/lib/sales/flow-data.ts`) laden na de rijen nog een keer alle bedrijven en contacten; dat is een tweede ronde na de eerste en kan beter tegelijk.

**Helpt een betaald abonnement?** Nauwelijks voor deze klacht. De traagheid zat in hoe de pagina's laadden (alles ophalen, na elkaar, regels per rij), niet in de grootte van de server; met 800 bedrijven en 2.000 contacten is de database klein. Supabase Pro (ongeveer 25 dollar per maand) geeft geen pauze na een week zonder gebruik, dagelijkse backups en de mogelijkheid van een grotere server (compute add-on, extra kosten); dat is de moeite waard voor een productieomgeving, maar maakt deze pagina's niet merkbaar sneller. Een groter plan bij Render (de hosting van het portaal) geeft meer geheugen en rekenkracht, niet snellere pagina's. Wat wel veel scheelt en niets kost: de Render service dicht bij de database draaien. Het Supabase project Nordavo staat in `eu-west-1` (Ierland); kies bij Render de regio Frankfurt (zie [work.md](./work.md)). Elke vraag aan de database over de oceaan kost anders zo'n 90 ms extra.

## Activities

Elke rij heeft een type, een kanaal en een bron.

| Veld | Waarden |
| --- | --- |
| Type | `contact` (bellen, mail, LinkedIn), `reply`, `meeting`, `change` (een veld gewijzigd, met oude en nieuwe waarde), `note`, `view` (een beller opende een contact), `system` |
| Kanaal | `bellen`, `mail`, `linkedin`, `meeting`, `system` |
| Bron | `handmatig`, `instantly`, `seleqt`, `calcom`, `claude`, `apify`, `prospeo`, `bcc` (mail met je BCC adres, zie [mail.md](./mail.md#bcc-logging-inkomende-mail)), `import`, `system` en de oude `webpartners`, `onepage` |
| Richting | `inbound` of `outbound` |

- **Geen dubbelen.** Iets uit een ander systeem heeft een `external_id`; dezelfde id twee keer wordt één keer opgeslagen. Claude kan dus veilig twee keer ophalen.
- **Wie en waarvandaan.** `created_by` is de persoon (bij Claude de eigenaar van het token), `source` de herkomst.
- **Partners en bellers.** Een contactmoment met een partner heeft `partner_id`; alles wat een beller doet heeft `caller_id`.
- **Sequences.** Een concepttekst die Claude voor een stap schrijft (`draft_sequence_text`, via `sales_draft_step`) is een `change` op de sequence zelf (`sequence_id`, veld `draft_body`), want een stap hoort bij geen bedrijf.
- **Volgorde.** Rijen slepen in de tabel is één `change` per keer slepen (veld `manual_position`, op de gesleepte rij, met oude en nieuwe positie). De eerste keer slepen nummert alle rijen van de weergave; ook dat is één rij in Activities.

## Regels die de database afdwingt

| Regel | Waar |
| --- | --- |
| Elke wijziging van een bedrijf of contact is een `change` in Activities met actor en bron, voor elke kolom die `sales_update()` mag schrijven (behalve `last_attempt_at`, dat bij elke call meeloopt en al een call in Activities is) | Trigger `sales_log_changes` |
| Rijen slepen is één activity per keer, niet één per rij | `sales_set_positions()` |
| Route is een keuzelijst: Mobile, Main number, Via reception, LinkedIn, Mail | `contacts_route_check` |
| Een concept voor een sequence stap komt in Activities op de sequence | `sales_draft_step()` |
| Alleen toegestane kolommen wijzigen, alleen met de module Sales | `sales_update()`, `sales_actor()` |
| Een reply op welk kanaal ook pauzeert het bedrijf: sequences op pauze, open belstappen vervallen | Trigger op `activities`, `sales_pause_company()` |
| Een positieve reply, interesse of meeting zet het bedrijf in de pipeline | Trigger op `activities`, `sales_advance_stage()` |
| Een reply die op review wacht telt pas mee na acceptatie | `review_status = 'pending'` wordt overgeslagen in de trigger |
| Fases 4 tot en met 7 uit recruitment; Won maakt het bedrijf klant | `sales_sync_recruitment_stage()`, `companies_track_stage()` |
| Een sequence start alleen als hij actief is en elke mail en LinkedIn stap een goedgekeurde tekst heeft | `sales_start_sequence()` |
| Zelf een tekst schrijven of wijzigen telt als goedgekeurd door jou | Trigger `sequence_steps_track_approval` |
| Een inschrijving zonder open stappen is klaar | Trigger `sequence_tasks_finish_enrollment` |
| Afmelden zet het contact in suppression en op Do not contact | Trigger op `activities` |
| Benaderbaar is wie niet in suppression staat | `is_contactable()` |
| Een route heeft een vast type of een type uit Settings, Sales lists | Trigger `sales_routes_check_type` |
| Alleen een admin of Claude koppelt een route; Done komt alleen van verwerken; een route met eigen bedrijven wordt niet gekoppeld | Trigger `sales_routes_guard` |
| Een bedrijf zit in hooguit één open route met eigen bedrijven (tenzij force), en een bedrijf in zo'n route is bezet | `sales_add_route_members()`, `sales_occupancy`, `sales_is_free()`, `sales_check_outreach()` |
| Een afgelopen route stopt en wacht op To process; pas verwerken verplaatst de bedrijven zonder reply, open replies blokkeren tenzij force | `sales_finish_routes()`, `sales_process_route()` |

**De 30-dagenregel is vervallen.** Die blokkeerde contact via meerdere kanalen binnen een week, en dat is juist de bedoeling van een sequence. Alleen suppression telt nog.

## Tabel en bord

Leads, Contacts, Pipeline en de bellijsten zijn één spreadsheettabel (`src/components/sales/data-grid.tsx`) met een bord ernaast.

- **Keuzelijsten** voor leadstatus, pipelinefase, contactstatus, tier, rol, route, prio, categorie en ICP. Een waarde buiten de lijst wordt geweigerd, ook bij plakken.
- **Lost vraagt een reden**, overal: slepen op het bord, een cel in de tabel, plakken of de bulkbalk. De tabel opent dan dezelfde dialoog als het bord en slaat fase en reden samen op. Ongedaan maken zet beide terug.
- **Alles in Activities**: elke cel, elke bulkwijziging, vastzetten en slepen (zie Activities).

## Binnengekomen en triage

Pagina: **Sales, Incoming** (`/dashboard/inbox`). Elke lead staat altijd in precies één bucket of flow (`companies.bucket`):

| Bucket | Betekenis | Wie werkt eraan |
| --- | --- | --- |
| Incoming | Nieuw, nog geen bestemming. Op de pagina Incoming alleen ICP GO; zonder oordeel staat een lead onder *To judge* | De eigenaar |
| Find number | Naar Max voor een nummer (leadstatus Enrich) | Max |
| Call | Op een bellijst (`bucket_view_id`) of bij een externe beller (`bucket_caller_id`) | De lijst of de beller |
| Mail campaign | In een mailcampagne in Instantly (`bucket_campaign_id`) | De campagne |
| LinkedIn campaign | In een LinkedIn campagne in Seleqt | De campagne |
| Sequence | In een sequence van het portaal | De eigenaar |
| Pipeline | Warm, in de pipeline | De eigenaar |
| Parked | Tot een datum (`bucket_until`), komt dan terug als volgende actie | De eigenaar |
| No go | Met een reden (`bucket_reason`), leadstatus No go | |
| Free | Benaderd zonder resultaat, klaar voor een nieuwe bestemming | |

- **Per lijst.** Een nieuwe lead krijgt de lijst waarmee hij binnenkwam (`source_list`): de partner ("Partner X"), anders de bron en de ISO week van de dag waarop hij binnenkwam ("Apify week 48" voor een run op 23 november 2026). Incoming en To judge zijn per lijst gegroepeerd en tonen per lijst het totaal, hoeveel GO, NO GO en nog te beoordelen, en hoeveel GO leads nog geen bestemming hebben.
- **Alleen GO in Incoming** (sinds 29 november 2026, `20261129000000_no_go_bucket.sql`). Incoming toont de GO leads zonder bestemming. Een lead zonder ICP oordeel staat in de tab *To judge* (in de database gewoon bucket incoming) tot iemand GO of NO GO geeft. NO GO en Do not contact staan nooit in Incoming.
- **NO GO gaat vanzelf naar No go.** Een NO_GO oordeel (via `set_icp_verdict`, `update_companies`, de leadpagina of een nieuw bedrijf met oordeel) zet de leadstatus op No go en de bucket op No go met reden "ICP NO GO: <reden>". Dat doet een trigger in de database (`companies_icp_bucket`) via `sales_set_bucket`, dus elke verplaatsing staat in Activities. Een oude flow stopt zoals bij triage: een beller geeft de contacten terug, een wachtende campagne stopt. Uitzonderingen: own contact, een bedrijf in de pipeline en Do not contact; die houden hun bucket (en Do not contact zijn status).
- **Van NO GO naar GO** (of het oordeel leeg gemaakt): de lead gaat van No go terug naar Incoming, behalve als hij om een andere reden No go is (Nee / geen interesse of Nu niet van het belscherm).
- **Opruimen.** De NO GO leads van voor deze regel (de run van 23 november) zet `scripts/sql/2026-11-29-no-go-cleanup.sql` eenmalig in No go: eerst de tellingen, dan de verplaatsing langs dezelfde weg. Leads zonder oordeel blijven staan.
- **Per bucket** het aantal en wie eraan werkt (beller, lijst, campagne of eigenaar).
- **Triage.** Kies per lead of voor een selectie **Send to**: Find number, Call (bellijst of externe beller, eventueel tot een datum), Mail campaign, LinkedIn campaign, Park until, No go met reden, of terug naar Incoming. Dat kan op Incoming, in de tabel Leads (bulkbalk) en op de leadpagina. Alles gaat via `sales_triage()`: één bucket per lead, de oude flow stopt (een beller geeft de contacten terug, een wachtende campagne stopt) en elke verplaatsing staat in Activities (veld `bucket`).
- **Bellijst.** Een lead die triage op een bellijst zet, komt op die lijst na de contacten die de weergave zelf vindt, ook als de filters hem niet zouden tonen.
- **Vanzelf.** In de pipeline komen zet de bucket op Pipeline, parkeren op Parked, Lost op Free. Een sequence starten zet hem op Sequence; een sequence of campagne die eindigt zonder reply maakt de lead weer Free.
- Bij de migratie kreeg elke bestaande lead een bucket uit zijn leadstatus, fase, sequences en beller; de rest staat op Incoming.

## Bezet door een campagne, bellijst of route

Eén model voor waar een lead zit: de view `sales_occupancy` (campagnes, sequences, bellijsten, bellers en routes met eigen bedrijven, kind `route`) per bedrijf en contact, met kanaal, sinds, tot, of er een reply was en of het nog loopt.

- **Leadpagina:** blok *Where this lead is* met de bucket, Free of Occupied, en elke campagne, lijst, sequence of route.
- **Tabellen:** kolommen *Bucket*, *Came in with*, *Occupied by* en *Free* (onder Columns). Filter op Free = Yes voor de vrije leads.
- **Niet dubbel.** Een lead zit in hooguit één lopende campagne (wachtend of actief). Een tweede wordt geweigerd met de naam van de campagne waarin hij zit (trigger `campaign_members_one_running`); triage slaat bezette leads over en noemt ze, tenzij je *Also leads that are occupied* aanvinkt.
- **Weer vrij.** Een campagne die klaar is zonder reply maakt de lead vanzelf vrij (bucket Free). Een reply op het kanaal van een lopende campagne zet de lead in die campagne op Replied.

## Routes

`/dashboard/routes`, in het menu Sales onder *Routes*. Sinds 30 november 2026 zijn Sequences en Running routes één plek (`20261130000000_routes_merged.sql`), en Routes is de enige plek: geen tabbladen, geen aparte pagina's Campaigns en Sequences in het menu of in de zoekfunctie. Eén tabel met alles wat er loopt aan outreach.

**Elke campagne en elke sequence heeft een route** (`20261130010000_routes_everything.sql`). Bij de migratie kreeg elke campagne en elke sequence zonder route er vanzelf een, gekoppeld en met dezelfde naam; ook een campagne of sequence die later komt (bijvoorbeeld van Claude met `upsert_campaign`) krijgt meteen zijn route. Oude campagnes en sequences die al klaar waren, werden routes op Done: die zie je met *Show done too*. Een bestaande route met de hand met dezelfde naam als een campagne werd aan die campagne gekoppeld in plaats van een tweede route te krijgen. In de kolom *Linked to* (en in de open route) is de naam van de campagne of sequence een link naar zijn pagina (`/dashboard/sequences/campaigns/<id>` of `/dashboard/sequences/<id>`), een bellijst opent in de tabel Contacts (`/dashboard/contacts?view=<id>`). De oude lijstpagina's `/dashboard/sequences` en `/dashboard/sequences/campaigns` bestaan nog op hun adres, met bovenaan een regel dat alles op Routes staat; de terugknop op de pagina van een campagne of sequence gaat naar Routes.

Een route is één batch bedrijven op één plek: een mailcampagne in Instantly, een LinkedIn campagne in Seleqt, zelf bellen, bij Max om nummers te zoeken, bij Max om te bellen, een Excel of CSV bestand, een sequence van het portaal, of iets anders. Julius houdt de regie: na het einde gaat er niets vanzelf verder, hij verwerkt de batch eerst.

**Route type.** Elke route heeft een type (`route_type`). De vaste types:

| Type | Waarde | Betekenis |
| --- | --- | --- |
| Instantly (mail) | `instantly` | Een mailcampagne in Instantly |
| Seleqt (LinkedIn) | `seleqt` | Een LinkedIn campagne in Seleqt |
| Calling myself | `own_call` | Je belt ze zelf |
| Max: find numbers | `max_numbers` | Een CSV naar Max om nummers te zoeken; de lijst komt terug |
| Max: calling | `max_call` | Max of Noord50 belt ze |
| Excel or CSV | `excel` | Bijgehouden in een bestand buiten het portaal |
| Portal sequence | `sequence` | Een sequence van het portaal |
| Other | `other` | Al het andere |

Eigen types voeg je toe onder **Settings, Sales lists**, lijst *Route types* (`list_key` `route_type`): een korte waarde van kleine letters, cijfers en `_`, tot 40 tekens. De vaste types hernoem, leg je uit, zet je op volgorde of verberg je daar. De database weigert een type dat niet vast is en niet in de lijst staat (trigger `sales_routes_check_type`). Het oude kanaal is bij de migratie een type geworden: mail Instantly, linkedin Seleqt, call Calling myself of Max: calling (een route van Noord50 of Max), other Other; een campagneroute kreeg het type van zijn campagne.

**Bedrijven per route.** Een route hangt aan precies één campagne (Instantly of Seleqt), één sequence of één bellijst, of aan niets.

- **Gekoppeld:** de bedrijven komen uit de koppeling, zoals voorheen. Alleen een admin of Claude (de MCP) zet of wijzigt de koppeling; de database weigert anderen (trigger `sales_routes_guard`). Een campagne, sequence of bellijst die verdwijnt, haalt de koppeling weg.
- **Zonder koppeling:** de route heeft eigen bedrijven (`sales_route_members`). Claude voegt ze toe met `add_route_companies` (ids of domeinen, ook samengevoegde domeinen), of je plakt in de route een lijst met domeinen, websites of mailadressen. Eruit halen kan ook (`remove_route_companies`, of in de route). Elk bedrijf dat erin of eruit gaat, staat in Activities. Overgeslagen, met de reden: al in de route, do not contact, no go, own contact, en tenzij je toch doorgaat (force): in een andere open route, in een lopende campagne of sequence, op een bellijst. Een route met eigen bedrijven kan pas gekoppeld worden als ze eruit zijn.
- **Met de hand:** een route zonder koppeling en zonder eigen bedrijven telt het aantal dat je zelf invult (`company_count`, *counted by hand*). Dat geldt ook voor een gekoppelde route waarvan de campagne (of sequence) nog geen geregistreerde leden heeft: dan toont de tabel het getal met de hand met de hint *by hand* (`counted_by_hand` is waar als `company_total` 0 is en `company_count` gevuld). Zodra de leden geregistreerd zijn, telt de koppeling weer.
- **CSV voor Max.** In de route download je de bedrijven als CSV (`/dashboard/routes/<id>/export`), bijvoorbeeld om naar Max te sturen.
- De view `sales_route_companies` geeft per route de bedrijven, uit de koppeling of eigen, met sinds wanneer (`since`) en waarlangs (`via`: route, campaign, sequence of call_list). Claude leest ze met `list_route_companies`.

| Veld | Waarden |
| --- | --- |
| Naam | Vrije tekst, verplicht |
| Type | Een vast type of een eigen type uit Settings, Sales lists, of leeg. Bij een koppeling vult een leeg type zich vanzelf |
| Status | Planned, Running, Paused, To process of leeg. Done komt alleen van verwerken. Een campagneroute volgt de campagne (draft Planned, active Running, paused Paused, finished To process); een gestopte route is To process, een verwerkte route Done |
| Gestart op, eindigt op | Datum of leeg; een lege einddatum toont *nog niet duidelijk* |
| Gekoppeld aan | Campagne, sequence of bellijst (`campaign_id`, `sequence_id`, `view_id`), hooguit één |
| Companies, running, replies, open replies | Het aantal bedrijven (uit de koppeling of eigen, anders met de hand), hoeveel nog lopen, hoeveel replyden en hoeveel replies nog op iemand wachten (`open_reply_count`) |
| Na het einde | Cooled down (standaard), Free, Next route met de volgende route, of Leave as they are (`after_end`, `next_route_id`) |
| Stand van zaken | Lange vrije tekst (`status_note`) |
| Volgende actie | Korte tekst met een datum (`next_action`, `next_action_on`). Een datum in het verleden kleurt rood (*Overdue*) |
| Wie | Vrije tekst, bijvoorbeeld Max of de beller |

**Tellen** (view `sales_routes_overview`). Bedrijven: uit `sales_route_companies` (`company_total`), of het aantal met de hand (`counted_by_hand`). Replies: een reply sinds het bedrijf in de route kwam. Open replies: een reply die nog op een persoon wacht, of een reply die op review wacht (`sales_reply_open`, dezelfde regel als *Replied, waiting for you*). Running: bij een campagne de leden die wachten of actief zijn, bij een sequence de actieve of gepauzeerde inschrijvingen zonder reply, bij eigen bedrijven de bedrijven zonder reply; een gestopte route heeft er geen.

**Bezet.** Een bedrijf in een open route met eigen bedrijven is niet vrij: `sales_occupancy` (kind `route`), *Occupied by* Route (in de tabel en op de leadpagina als "Route: <naam>"), `sales_is_free` en `get_occupancy` noemen de route, en `check_outreach` weigert het met "route X". De bucket van het bedrijf verandert niet. Een bedrijf zit in hooguit één open route van zichzelf, tenzij je toch doorgaat.

- **Bezet tot verwerkt.** Staat een route op To process, dan blijft elk bedrijf ervan bezet tot de route verwerkt is, ook de bedrijven van een gekoppelde campagne of sequence die zelf al klaar is. Pas *Mark as processed* maakt ze vrij (of zet ze door volgens *Na het einde*); tot dan staat er "Route: <naam> (to process)".

**Het einde.** Een route eindigt de dag na de einddatum, of zodra zijn campagne op finished staat. De dagelijkse job `sales-routes-finish` (06:30 Amsterdam, `.github/workflows/sales-jobs.yml`) roept `sales_finish_routes()` aan en stopt zo'n route één keer: lopende campagneleden zonder reply gaan op finished, inschrijvingen zonder reply op finished met hun open stappen geannuleerd. Een bellijst of een route met eigen bedrijven heeft niets te stoppen. Daarna staat de route op **To process** (`stopped_at`), met de volgende actie *Process the route* voor vandaag als er nog geen volgende actie was. Verder verplaatst er niets. De job meldt per route hoeveel bedrijven en open replies er zijn.

**Verwerken.** Als de batch klaar is, klik je in de route op **Mark as processed** (of Claude doet `process_route`, alleen als je daarom vraagt). Pas dan krijgen de bedrijven zonder reply de keuze van de route en wordt de route Done (`sales_process_route`). Een route die nog loopt, wordt eerst gestopt.

- **Open replies blokkeren.** Wacht er nog een reply op iemand, dan weigert verwerken met het aantal. Handel de replies eerst af, of kies *toch doorgaan* (force); de bedrijven met een reply blijven dan waar ze zijn.
- **Na het einde:**

| Keuze | Wat er gebeurt |
| --- | --- |
| Cooled down | Bucket Free en leadstatus Cooled down, met `recontact_from` over een week (na de week maakt `sales_daily_tick` ze weer Ready) |
| Free | Bucket Free en leadstatus Ready, meteen |
| Next route | Naar de volgende route: een campagne als wachtend lid (`sales_triage`, zoals *Send to*), een sequence via `sales_start_sequence`, een bellijst via `sales_triage`, of bij een route zonder koppeling als eigen bedrijven (`sales_add_route_members`). Kan dat niet (geen volgende route, al afgelopen, een campagne die klaar is, een sequence die niet kan starten, het bedrijf wordt geweigerd), dan Cooled down met de reden als notitie in Activities |
| Leave as they are | Er gebeurt niets met ze; je beslist later zelf |

- **Een reply wordt nooit verplaatst.** Een reply pauzeert het bedrijf al (`sales_pause_company`) en zet het campagnelid op Replied. Julius neemt replies met de hand over; de leadpagina zet *Replied, waiting for you* in het blok *Where this lead is*, met de naam van de route.
- **Ook niet verplaatst:** bedrijven in de pipeline, geparkeerd, no go, do not contact, nee of geen interesse, nu niet, of bezet door een andere campagne, sequence of bellijst. Ze staan als *skipped* in de samenvatting.
- **Alles in Activities.** Elke verplaatsing is een bucket wijziging en een wijziging van de leadstatus, met de bron van wie verwerkte (handmatig of claude). Een beller geeft de contacten terug (niet bij Leave as they are).
- **Eén keer.** De route krijgt `finished_at` en een samenvatting (`finish_result`: verplaatst, cooled down, free, gelaten, overgeslagen, fallbacks, open replies, of er toch werd doorgegaan, en wie verwerkte). Een verwerkte route neemt geen bedrijven meer aan.

**De tabel.** Toevoegen met alleen een naam; de rest vul je in de tabel. Tekst, getallen en datums slaan op als je het veld verlaat, de keuzes meteen. De Stand van zaken is breed, de volgende actie heeft de datum ernaast, de naam blijft links staan als je opzij scrollt. Het pijltje voor de naam opent de hele route over de volle breedte: de lange tekst, de bedrijven (plakken, eruit halen, CSV), *Mark as processed* en wat er bij het verwerken gebeurde. Verwijderen met het prullenbakje (met bevestiging). Standaard op status (To process bovenaan, dan Running, Planned, Paused, leeg) en daarna op einddatum, vroegste eerst. *Show done too* toont ook de verwerkte routes (met het aantal erbij), onderaan en de laatst verwerkte eerst; standaard uit, want alle oude campagnes en sequences zijn routes op Done.

- Claude: `list_routes`, `list_route_companies`, `add_route`, `update_route`, `delete_route`, `add_route_companies`, `remove_route_companies` en `process_route`; `null` maakt een veld leeg. Elke wijziging bewaart wie en hoe (`updated_by`, `updated_source` handmatig, claude of system); een rij van Claude heeft een robotje bij de naam. Kom je terug in het browsertabblad, dan haalt de pagina de nieuwe stand op.
- Tabellen `sales_routes` en `sales_route_members` (`20261127010000_sales_routes.sql`, `20261129020000_sales_routes_linked.sql`, `20261130000000_routes_merged.sql`, `20261130010000_routes_everything.sql`), alleen voor wie de module Sales heeft (bellers niet). Regels in `src/lib/sales/routes.ts`, job `src/jobs/sales-routes.ts`, MCP `src/lib/mcp/routes-tools.ts`, tests `tests/routes.test.ts`, `supabase/tests/sales_routes.test.sql` en `supabase/tests/sales_routes_linked.test.sql`.

## Campagnes in Instantly en Seleqt

Op **Sales, Routes**: elke campagne heeft daar zijn eigen route (type Instantly of Seleqt, gekoppeld aan de campagne), ook een campagne die Claude later aanmaakt. *Linked to* opent de campagnepagina (`/dashboard/sequences/campaigns/<id>`) met elke lead met status, sinds en reply. De oude lijst `/dashboard/sequences/campaigns` bestaat nog op zijn adres, maar staat niet meer in het menu of de zoekfunctie.

- **Claude** registreert campagnes en leden met `upsert_campaign` en `register_campaign_members` (taak `claude-campaigns`, [claude-jobs.md](./claude-jobs.md)). Leads die het portaal naar een campagne stuurt staan op *queued* tot Claude ze in Instantly of Seleqt zet.
- **Instantly** heeft ook een fallback job: `s8-instantly-campaigns` (met `INSTANTLY_API_KEY`) haalt de campagnes en hun leads op.
- **Seleqt** heeft geen API die het portaal kent: plak of upload de export op de campagnepagina (*Import leads*: een kolom met mailadres of LinkedIn link, en eventueel status en replied). LinkedIn links worden gematcht op `contacts.linkedin_key`.
- Campagnes staan in `campaigns` (nu met `provider`, `status`, `ended_at`) en de leden in `campaign_members`.
- **Import uit een campagne.** Elke import van campagnedata (`register_campaign_members`, *Import leads* op de campagnepagina, `s8-instantly-campaigns`) zet het bedrijf waar het is, nooit op New. Nog in een lopende campagne (Active of Paused): In outreach, bucket Mail campaign of LinkedIn campaign met de campagne, en een campagnelid. Campagne of lid klaar zonder reply: Cooled down met `recontact_from` over een week, bucket Free als hij nog op Incoming stond. Een lid van een afgelopen campagne wordt altijd finished. Do not contact, No go, Nee / geen interesse, Nu niet, own contact, de pipeline en een reply blijven zoals ze zijn; een own contact komt terug onder `refused_own_contact`. Het antwoord telt de bedrijven die veranderden (`lead_status`). Een lid op *queued* dat stopt, was nooit verstuurd en verandert niets (`20261129010000_campaign_import_status.sql`, test `supabase/tests/campaign_import_status.test.sql`).
- **Bedrijven uit een campagne toevoegen.** `upsert_companies` kent alleen de bronnen apify en prospeo en zet een nieuw bedrijf op New. Registreer zo'n bedrijf daarna altijd met `register_campaign_members`. Zo kwamen op 14 november 2026 ongeveer 2.136 bedrijven uit oude campagnes op New binnen (bron apify); het eenmalige herstel staat in `scripts/sql/2026-11-29-old-campaign-companies.sql`.

## Keuzelijsten en prio

Pagina: **Settings, Sales lists** (admin). Per lijst: namen, uitleg, volgorde en verbergen.

| Lijst | Wat kan | Waarom |
| --- | --- | --- |
| Prio | Extra niveaus tot 20, elk met uitleg | Geen regels hangen aan prio |
| Category | Eigen categorieën toevoegen en verwijderen | Geen regels hangen aan categorie; de database controleert de waarde (`companies_check_category`) |
| Lead status | Hernoemen, uitleggen, volgorde, verbergen | De regels gebruiken de statussen, dus geen nieuwe |
| Contact status | Idem | De belregels gebruiken ze |
| Call screen outcomes | Idem, de uitleg staat onder de knop | Elke knop past een belregel toe in `sales_log_call` |
| Signal types | Extra soorten tot 40 tekens, hernoemen, uitleggen, volgorde (= sterkte), verbergen | Geen regels hangen aan een soort; de volgorde bepaalt het sterkste signaal op het belscherm (`20261124310000_call_screen_signals_cheatsheet.sql`) |
| Route types | Eigen types tot 40 tekens toevoegen, de vaste hernoemen, uitleggen, volgorde, verbergen | Geen regels hangen aan een type; de database controleert de waarde (`sales_routes_check_type`), zie Routes |

Vast blijven: de pipelinefases, de route, de rol en tier van contacten en de ICP waarden. Een verborgen optie wordt niet meer aangeboden, maar rijen die hem hebben houden hun naam. Per bedrijf staat de **reden voor de prio** (`prio_reason`) op de leadpagina en als kolom *Prio reason*; de uitleg van het prioniveau staat erbij. De uitleg van een prioniveau staat op het belscherm naast de prio: daar zeg je zelf wat P1, P2 en P3 betekenen. De lijsten staan in `sales_choice_options` (`20261123410000_sales_choice_lists.sql`, `src/lib/sales/choices.ts`). Onder de lijsten staat ook de **Call cheat sheet** (de spiekbrief van het belscherm, tabel `sales_call_cheatsheet`), zie [calls.md](calls.md).

## Eigen kolommen

In elke salestabel (Leads, Contacts, Pipeline, bellijsten): **Columns, Add your own column**. Een eigen kolom is een eigen veld van type company (bedrijf) of contact (contactpersoon): tekst, lange tekst, getal, datum, ja/nee, keuze, meerkeuze of link.

- Vullen zoals elke cel: typen, plakken uit Excel, de bulkbalk en ongedaan maken. Filteren, sorteren en slepen zoals de vaste kolommen; een weergave bewaart ze.
- Elke wijziging uit de tabel staat in Activities als veld `cf:<sleutel>` (`sales_set_custom_field`).
- Een kolom van type company staat ook op de leadpagina (blok Custom fields) en onder Settings, Fields, waar je hem hernoemt, de volgorde aanpast of archiveert.
- Waarden staan in `companies.custom_fields` en `contacts.custom_fields` (`20261123420000_sales_custom_columns.sql`).

## Bedrijven volgen

Op de leadpagina **Follow vacancies** (of kolom *Followed*, of de MCP tool `follow_company`). Komt er bij een gevolgd bedrijf een vacature binnen met een dev of data titel (`sales_is_dev_data_title`, gelijk aan `src/lib/sales/follow.ts`), dan:

- staat er een regel in de tijdlijn van het bedrijf, en
- krijgt de eigenaar (of wie het bedrijf volgt) een Work taak *New vacancy at ...* met prioriteit high, gekoppeld aan de lead.

Eén keer per vacature. Claude controleert de gevolgde bedrijven met de taak `claude-followed` ([claude-jobs.md](./claude-jobs.md)).

## Excel-import van de bellijst

Pagina: **Beheer, Import**, blok *Call list (Excel)*. Leest `Nordavo_bellijst_4.xlsx` in de browser (de tabs Bellen, Vacatures, Overige contacten en Nog verrijken) en schrijft zonder dubbelen. Opnieuw importeren maakt niets dubbel en overschrijft niets wat het team veranderde; het vult alleen lege velden.

- **Kolommen herkennen.** Kopjes worden ruim herkend: hoofdletters, leestekens en spaties tellen niet mee, en een kopje met een extra woord ("Telefoon (mobiel)", "Datum laatste poging", "Status oud") telt ook. Ook een tab met een extra woord ("Bellen (340)") wordt gevonden.
- **Controleer de koppeling.** Voor je importeert toont het blok per tab welke kolom waarnaartoe gaat, welke kolommen worden overgeslagen en welke velden niet gevonden zijn. Leg die naast het echte bestand voordat je op Import drukt; een kolom die je mist, hernoem je in Excel naar een van de bekende namen (`src/lib/sales/call-list-import.ts`).
- **LinkedIn.** Een link gaat waar hij naartoe wijst, in welke kolom hij ook staat: `/company/` naar het bedrijf, `/in/` naar de persoon. Een link van geen van beide soorten blijft bij het bedrijf als hij in de bedrijfskolom stond, en vervalt in de persoonskolom.
- **Route.** Wordt een van de vaste routes. Wat er niet op lijkt, komt als "Route: ..." in de notitie van de beller, zodat niets verloren gaat.
- **Belgeschiedenis.** De oude status, pogingen en laatste poging worden de contactstatus én een call in de tijdlijn: type `contact`, kanaal `bellen`, bron `import`, op de datum van de laatste poging (zonder datum op het moment van importeren, met "date of the call unknown" in de notitie). De uitkomst komt uit de oude status: Geen gehoor en Niet bereikt worden No answer, Terugbellen Call back, Afspraak Meeting planned, Interesse Reached: interested, Geen interesse Reached: not interested, Doorverwezen Referred, Verkeerde persoon Wrong person, Verkeerd nummer Wrong number, Bereikt de oude `bereikt`. Een status die niets over een call zegt (Nieuw, Enrich, Niet benaderen) geeft alleen een call als er pogingen of een laatste poging zijn, zonder uitkomst. De external id is `import:call:<contact>:<uitkomst>:<datum>`: dezelfde regel twee keer importeren is één call; een nieuwer bestand met een nieuwere poging voegt die toe. Let op: zo'n call telt mee voor de pipeline, dus een oude status Afspraak of Interesse zet het bedrijf in de pipeline.

## Sequences

Op **Sales, Routes**: elke sequence heeft daar zijn eigen route (type Portal sequence, gekoppeld aan de sequence); daar zie je het einde en verwerk je de batch. *Linked to* opent de pagina van de sequence (`/dashboard/sequences/<id>`) met de stappen en teksten. De oude lijst `/dashboard/sequences` (met *New sequence*) bestaat nog op zijn adres, maar staat niet meer in het menu of de zoekfunctie.

1. **Maak een sequence** met een naam en een omschrijving. Claude leest de omschrijving als het concepten schrijft.
2. **Voeg stappen toe**: kanaal (mail, LinkedIn of bellen), dag (0 is de start), bij mail een onderwerp, en de tekst. De volgorde pas je aan met de pijltjes.
3. **Teksten**: per stap staat links de goedgekeurde tekst (die wordt gebruikt) en rechts het concept. Claude schrijft concepten met `draft_sequence_text` (via `sales_draft_step`, dus met een regel in Activities met bron `claude`); met **Approve** wordt het concept de tekst, met **Reject** verdwijnt het. Zelf een tekst schrijven of aanpassen telt als goedgekeurd door jou. Belstappen hoeven geen goedkeuring.
4. **Activeer** de sequence. Een concept sequence of een archief sequence kan niet starten.
5. **Start voor bedrijven**: zoek bedrijven op naam of domein (zonder zoekterm zie je de bedrijven op Ready), kies een startdatum en start. Elke stap wordt een taak op zijn dag (`sequence_tasks`), het bedrijf gaat naar In outreach (leadstatus `in_sequence`) en het contact ook naar In outreach. Bedrijven op No go of Do not contact worden geweigerd.
6. **Ingeschreven bedrijven**: status, stappen en de volgende stap. **Pause** laat de open belstappen vervallen, **Resume** zet stappen vanaf vandaag weer open, **Stop** beëindigt alles.

Wie doet de stappen?

- **Mail** en **LinkedIn**: Claude zet ze klaar in Instantly en Seleqt (`list_sequence_tasks`, daarna `update_sequence_tasks`). Een klaargezette stap staat in Activities als uitgaand contact.
- **Bellen**: de belstap staat op zijn dag in de belwachtrij; een belresultaat sluit hem.

Na een reply pauzeert het bedrijf automatisch. Claude pauzeert het daarnaast in Instantly en Seleqt.

## Bellen en bellijsten

Een bellijst is een opgeslagen weergave van de Contacten tabel (`sales_views` met `is_call_list`). Een admin zet een lijst open voor bellers tot een datum en in een volgorde (`call_list_callers`), in het portaal of via Claude (`open_list_for_callers`). Op het belscherm houdt een beller een contact 30 minuten vast, zodat twee bellers niet dezelfde bellen. De knoppen zijn die van de oude Excel: geen gehoor, terugbellen, bereikt met of zonder interesse, meeting gepland, doorverwezen, verkeerde persoon, verkeerd nummer.

## Meetings

Het register (`public.meetings`) vervangt de meetingsheet: gepland, gehouden, goedgekeurd, afgekeurd, no show of geannuleerd. Een meeting van een beller krijgt standaard het tarief van die beller; goedkeuren legt vast wie en wanneer. Een Cal.com boeking met dezelfde uid is één meeting, en vult een geplande meeting van het belscherm van de laatste 14 dagen aan in plaats van een tweede te maken.

## Partners

Pagina: **Sales, Partners** (`/dashboard/partners`). Partners zijn mensen die leads aanbrengen. Net als een lead heeft een partner een **volgende actie met datum** (`next_action`, `next_action_date`, in de tijdlijn van de partner) en het blok met **taken, notities en bijlagen** (recordtype `partner`, Work taken in *Portal records*). Per partner: naam, bedrijf, mail, telefoon, LinkedIn, notities, status en eigenaar, het laatste contactmoment, de contactmomenten zelf en de leads die van deze partner kwamen (`companies.partner_id`) met hun leadstatus en fase. Een contactmoment loggen maakt een activity met `partner_id` (type contact) en werkt het laatste contactmoment bij. Een lead koppel je aan een partner met de server action `setCompanyPartner` (via `sales_update`, dus gelogd).

## Replies to review

Pagina: **Leads, Replies** (`/dashboard/leads/replies`). Claude haalt replies op uit Instantly en Seleqt. Is een reply duidelijk, dan logt Claude hem meteen. Twijfelt Claude, dan krijgt de reply `review_status = 'pending'` en een voorstel (`suggestion`): een classificatie, de uitkomst (positief, neutraal, negatief, afgemeld) en eventueel een leadstatus, fase of contactstatus met een korte reden. Julius kiest:

- **Accept**: het voorstel wordt toegepast (`sales_decide_reply`).
- **Other outcome**: accepteren met een andere uitkomst, leadstatus of fase.
- **Reject**: er verandert niets aan het bedrijf.

Het aantal openstaande replies staat op het Overzicht en komt uit `pendingReplyCount()` (`src/lib/sales/replies.ts`). Het bedrijf is al gepauzeerd zodra de reply binnenkomt, ook als hij nog op review wacht.

## Verrijken (Enrich)

Pagina: **Contacts, Enrich** (`/dashboard/contacts/enrich`). Contacten zonder nummer gaan naar Max: iedereen met status Enrich en de contacten van bedrijven met leadstatus Enrich. Max matcht op de LinkedIn URL van de persoon, dus contacten zonder LinkedIn worden apart geteld. Suppressed contacten en eenmanszaken of vof's gaan niet mee. De export staat in de exportgeschiedenis (`list_exports`, type `max_verrijking`). De import van Max vult alleen lege nummers, met Max als bron, en zet het contact op Enriched; een bedrijf op Enrich dat zo een nummer krijgt gaat terug naar Ready.

## Claude

Claude werkt via de MCP server van het portaal ([mcp.md](./mcp.md)) met de rechten van de eigenaar van het token. Het portaal heeft zelf geen koppeling met Instantly, Seleqt, Cal.com, Apify en Prospeo voor deze taken: Claude haalt de data daar op met zijn eigen connectors en schrijft het via de MCP in het portaal. De oude portaaljobs S1 tot S4 en S8 zijn fallbacks: op geen schema, alleen met de hand ([claude-jobs.md](./claude-jobs.md#fallback-jobs)). De Cal.com webhook blijft als inkomende extra ingang; de Cal.com taak van Claude is de hoofdroute en beide schrijven dezelfde afspraak (booking uid).

- **Lezen**: bedrijven, contacten, meetings, bellijsten, sequences met hun taken, replies om te reviewen, cijfers (`sales_stats`) en job runs.
- **Schrijven** (alleen met een schrijftoken en de module Sales): status, fase, prio, eigenaar, partner, volgende actie, pin en volgorde via `sales_update`; activities en replies; meetings; nieuwe bedrijven en vacatures; ICP-oordeel; concepten voor sequences; sequences starten en stappen afvinken; een bedrijf pauzeren; bellijsten openzetten (alleen als de eigenaar admin is); job runs loggen.
- **Altijd zichtbaar**: alles staat in Activities met bron `claude` (of de bron van de data, zoals `instantly` voor een reply) en met de eigenaar van het token als persoon. Elke geplande taak start en eindigt een job run met `triggered_by = 'claude'`; die staan op **Beheer, Jobs** onder *Claude's scheduled tasks*.
- **Grenzen**: Claude verwijdert niets, wijzigt nooit een goedgekeurde tekst (alleen concepten) en omzeilt `sales_update` niet.

De prompts van de geplande taken staan in [claude-jobs.md](./claude-jobs.md).

## Cijfers

De cijfers op het Overzicht, op **Report** en in het weekrapport (S10) komen uit `src/lib/sales/stats.ts`.

| Cijfer | Definitie |
| --- | --- |
| Calls | Activities op kanaal `bellen`, type `contact`, zonder het oude "op bellijst gezet" (`verstuurd`) |
| Reached | Calls met `reached_interested`, `meeting_planned`, `reached_not_interested`, `referred`, `wrong_person`, plus de oude `bereikt`, `terugbellen`, `afspraak` en `niet_geinteresseerd` |
| Mails | Uitgaande contacten op kanaal `mail` (Instantly logt `verstuurd`) |
| LinkedIn | Uitgaande contacten op kanaal `linkedin` |
| Replies | Type `reply` of een reply-uitkomst; positief telt pas na acceptatie |
| Meetings planned | Meetings geboekt in de periode |
| Held, approved, rejected, no show | Uit het register; goedgekeurd en afgekeurd op de datum van het besluit |
| Fees | Tarieven van de in de periode goedgekeurde meetings |
| Pipeline | Bedrijven per fase nu, plus in de periode de pipeline in, gewonnen en verloren |
| Per beller | Calls, bereikt, meetings en goedgekeurd per externe beller en per teamlid |

De recruitmentonderdelen van het rapport (doorlooptijd, hiring report) zijn ongewijzigd.

## Wat is verdwenen

| Weg | Waarom | In de plaats |
| --- | --- | --- |
| Pagina Lists | Bellijsten zijn opgeslagen weergaven, mailcampagnes zijn sequences | Call lists, Sequences, Contacts Enrich (Max) |
| Pagina Campaigns | Sequences vervangen campagnes | Sequences |
| S6 bellijst naar een Google Sheet voor Web Partners | Bellers werken in het portaal op het belscherm | Call lists en het belscherm |
| S7 mailcampagnes in Instantly met openingszinnen | Sequences met goedgekeurde teksten; Claude zet de stappen klaar | Sequences en de taak *claude-sequences* |
| S9 OnePageCRM sync en de OnePageCRM koppeling | De pipeline zit in het portaal. Ook het profiel versturen schrijft niets meer naar OnePageCRM; het veld *Deal in OnePageCRM* is van het vacatureformulier af (een oude waarde staat nog op de vacature) | Pipeline |
| S1 tot S4 en S8 op een schema | Claude's geplande taken doen dit werk | Fallback jobs, alleen met de hand |
| 30-dagenregel | Blokkeerde contact via meerdere kanalen | Alleen suppression |

De exportgeschiedenis (`list_exports`) blijft bestaan en staat op Contacts, Enrich. De oude routes `/dashboard/lists` en `/dashboard/campaigns` sturen door naar Call lists en Sequences. De koppelingen met Apify, Prospeo, Instantly en Google Sheets in `src/lib/integrations` zijn er alleen nog voor de fallback jobs. Van Google Sheets is alleen het lezen van de oude afsprakensheet over (`s8-webpartners-import`); `onepage.ts` is weg.

## Code

| Onderdeel | Waar |
| --- | --- |
| Datamodel en regels | `supabase/migrations/20261110010000_sales_crm.sql`, `20261110040000_sales_sequences_claude.sql`, `20261111000000_sales_gaps.sql` (route, logboek, slepen, concepten) |
| Tests van de regels | `supabase/tests/sales_crm.test.sql`, `supabase/tests/sales_sequences.test.sql`, `supabase/tests/sales_gaps.test.sql` |
| NO GO naar de bucket No go, Incoming alleen GO | `supabase/migrations/20261129000000_no_go_bucket.sql`, test `supabase/tests/no_go_bucket.test.sql`, `tests/no-go-bucket.test.ts`, opruimen `scripts/sql/2026-11-29-no-go-cleanup.sql`, tabs in `src/lib/sales/triage.ts` (`inboxTab`) |
| Excel-import | `src/lib/sales/call-list-import.ts`, `src/app/dashboard/import/call-list-actions.ts`, `src/components/import/call-list-import.tsx`, `tests/call-list-import.test.ts` |
| Types en labels | `src/lib/sales/database.ts`, `src/lib/sales/labels.ts` |
| Rijen van de tabellen | `src/lib/sales/data.ts`, `src/lib/sales/rows.ts`, `src/lib/sales/grid.ts`, `src/lib/sales/vacancies.ts` |
| Snelheid, vacatures, LinkedIn, rollen, dubbelen | `supabase/migrations/20261123300000_leads_performance_signals.sql`, `20261123310000_leads_links_roles.sql`, `20261123320000_leads_duplicates_merge.sql`, test `supabase/tests/leads_contacts.test.sql`, `tests/leads-contacts.test.ts` |
| Herkennen van personen en bedrijven | `src/lib/gtm/normalize.ts`, `src/lib/sales/contact-keys.ts`, `src/lib/sales/contact-match.ts`, `src/lib/sales/duplicates.ts`, `src/lib/gtm/lead-notes.ts` |
| Samenvoegen | `src/app/dashboard/leads/merge-actions.ts`, `src/components/leads/merge-buttons.tsx` |
| Cijfers | `src/lib/sales/stats.ts`, `src/lib/gtm/report.ts` |
| Replies to review | `src/lib/sales/replies.ts`, `src/app/dashboard/leads/replies` |
| Sequences | `src/lib/data/sequences.ts`, `src/app/dashboard/sequences`, `src/components/sequences` |
| Routes | `supabase/migrations/20261130000000_routes_merged.sql`, `src/lib/sales/routes.ts`, `src/app/dashboard/routes`, `src/components/sales/routes-table.tsx`, `src/lib/mcp/routes-tools.ts`, `src/jobs/sales-routes.ts`, `tests/routes.test.ts` |
| Partners | `src/lib/data/partners.ts`, `src/app/dashboard/partners`, `src/components/partners` |
| Verrijken | `src/lib/gtm/max.ts`, `src/lib/data/enrich.ts`, `src/app/dashboard/contacts/enrich` |
| MCP | `src/lib/mcp/sales-tools.ts` |
| Overzicht | `src/components/overview/sales-overview.tsx` |
| Jobs van Claude | `src/components/jobs/claude-runs.tsx`, `listClaudeRuns` in `src/lib/data/jobs.ts` |
