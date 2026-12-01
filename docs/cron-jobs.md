# Cron Jobs Configuration

Alle cron jobs kræver `CRON_SECRET` environment variabel sat i Dokploy.

## Environment Variable

```bash
CRON_SECRET=your-secure-random-string-here
```

Generer en sikker secret:
```bash
openssl rand -hex 32
```

---

## Deployment

Cron jobs køres via en dedikeret **cron sidecar container** (`cron/Dockerfile`) der bygges og pushes som `ghcr.io/mahope/timetrack-cron:latest` via GitHub Actions.

### Dokploy Setup

1. Opret en ny **Application** i Dokploy
2. Sæt image til `ghcr.io/mahope/timetrack-cron:latest`
3. Tilføj environment variables:
   - `CRON_SECRET` = samme værdi som i app-servicen
   - `APP_URL` = `https://timetrack.dk`
4. Tilføj GHCR registry credentials (PAT med `read:packages` scope)

---

## Cronjobs

Tidsplanerne følger `Europe/Copenhagen` og kommer fra [cron-sidecarens crontab](../cron/entrypoint.sh).
Ejer angiver det kodeområde, der skal undersøges, hvis jobbet fejler.
Se [cronjobs uden betaling](cron-uden-betaling.md) for forskelle mellem TimeTrack Cloud og selvhostede instanser.

| Endpoint | Tidsplan | Ejer | Formål |
| --- | --- | --- | --- |
| `/api/cron/data-export` | `*/2 * * * *` | Dataportabilitet | Behandler eksportkøen. |
| `/api/cron/import` | `*/2 * * * *` | Dataportabilitet | Behandler større importer fra køen. |
| `/api/cron/timer-cleanup` | `*/5 * * * *` | Tid | Rydder fastlåste stop-intentioner efter fem minutter. |
| `/api/cron/webhook-retry` | `*/5 * * * *` | Integrationer | Prøver forfaldne webhookleveringer igen med backoff. |
| `/api/cron/email-sync` | `*/5 * * * *` | Mail | Henter IMAP-beskeder til opgavekøen. |
| `/api/cron/refresh-tokens` | `*/5 * * * *` | Regnskab | Fornyer Dinero-tokens tæt på udløb. |
| `/api/cron/calendar-sync` | `*/15 * * * *` | Kalender | Synkroniserer aktive kalenderforbindelser. |
| `/api/cron/invoice-sync` | `*/15 * * * *` | Regnskab | Synkroniserer fakturastatus fra Billy og Dinero. |
| `/api/cron/end-of-day` | `*/15 * * * *` | Notifikationer | Sender dagsoversigt på brugerens lokale tidspunkt. |
| `/api/cron/idle-warning` | `*/15 * * * *` | Tid | Advarer om timere, der har kørt for længe. |
| `/api/cron/stability-watch` | `*/15 * * * *` | Drift | Finder stabilitetsfejl og udeblevne cronjobs og alarmerer ved tilstandsskift. |
| `/api/cron/recurring` | `0 * * * *` | Tid | Opretter tidsregistreringer fra gentagelsesskabeloner. |
| `/api/cron/migration-drift` | `30 * * * *` | Drift | Kontrollerer afvigelser i databasens migrationshistorik. |
| `/api/cron/demo-cleanup` | `15 * * * *` | Drift | Sletter demokonti efter 24 timer, kun med `DEMO_MODE=1`. |
| `/api/cron/scheduled-rates` | `5 0 * * *` | Tid | Anvender forfaldne satsændringer. |
| `/api/cron/daily-digest` | `0 8 * * *` | Notifikationer | Opsummerer dagens opgaver og gårsdagens aktivitet. |
| `/api/cron/webhook-cleanup` | `0 3 * * *` | Integrationer | Rydder gamle webhookleveringer, timerhændelser og cronlog. |
| `/api/cron/calendar-webhook-renew` | `0 3 * * *` | Kalender | Fornyer udløbende kalender-webhookabonnementer. |
| `/api/cron/prepaid-alerts` | `0 9 * * *` | Klippekort | Advarer om lav saldo eller udløb. |
| `/api/cron/budget-alerts` | `45 8 * * *` | Projekter | Advarer om projekter, der nærmer sig eller har overskredet budgettet. |
| `/api/cron/invoice-overdue` | `15 6 * * *` | Fakturering | Markerer sendte fakturaer med overskredet betalingsfrist. |
| `/api/cron/report-schedules` | `5 7 * * *` | Rapporter | Sender planlagte rapporter. |
| `/api/cron/manager-digest` | `30 5 * * *` | Enterprise | Sender ledere deres planlagte opsummering. |
| `/api/cron/compliance-forecast` | `0 6 * * 5` | Enterprise | Varsler om næste uges forventede arbejdstids- og hviletidsbrud. |
| `/api/cron/seat-reconciliation` | `20 7 * * *` | Abonnementer | Afstemmer fakturerede pladser med organisationernes behov. |
| `/api/cron/store-billing-sweep` | `15 5 * * *` | Abonnementer | Kontrollerer butikskøb for statusændringer ved tabte notifikationer. |
| `/api/cron/alunta-duplicate-subs` | `40 6 * * *` | Abonnementer | Finder dubletter blandt Alunta-abonnementer. |
| `/api/cron/client-status-report` | `10 8 * * *` | Rapporter | Sender tilvalgte kundeoversigter ved månedsskiftet med mulighed for indhentning. |
| `/api/cron/prepaid-renewals` | `45 6 * * *` | Klippekort | Behandler forfaldne fornyelser. |
| `/api/cron/recurring-invoices` | `50 6 * * *` | Fakturering | Opretter kladder fra forfaldne fakturaskabeloner. |
| `/api/cron/invoice-reminders` | `40 7 * * *` | Fakturering | Behandler planlagte betalingspåmindelser. |
| `/api/cron/churn-playbooks` | `30 8 * * *` | Abonnementer | Behandler fastholdelsesforløb. |
| `/api/cron/ai-suggestions` | `30 8 * * 1-5` | Opgaver | Genererer planlagte AI-forslag på hverdage. |
| `/api/cron/deadline-alerts` | `0 9 * * *` | Opgaver | Sender påmindelser om deadlines. |
| `/api/cron/drip-emails` | `0 9 * * *` | Abonnementer | Sender onboarding- og livscyklusmails med højst én pr. bruger om dagen. |
| `/api/cron/inactivity-check` | `0 10 * * *` | Notifikationer | Påminder brugere efter 14–29 dages inaktivitet. |
| `/api/cron/dunning` | `0 10 * * *` | Abonnementer | Følger op på mislykkede abonnementsbetalinger. |
| `/api/cron/unbilled-reminder` | `0 10 * * *` | Fakturering | Påminder om ufaktureret tid efter brugerens valgte hyppighed. |
| `/api/cron/coverage-reminder` | `30 6 * * *` | Tid | Advarer, når gårsdagens dækningsgrad var under brugerens tærskel. |
| `/api/cron/trial-reminder` | `0 9 * * *` | Abonnementer | Påminder om kommende udløb af prøveperiode. |
| `/api/cron/trial-expire` | `0 2 * * *` | Abonnementer | Afslutter forfaldne prøveperioder. |
| `/api/cron/weekly-summary` | `0 8 * * 1` | Rapporter | Opsummerer ugentlig aktivitet og omsætning. |
| `/api/cron/admin-digest` | `0 8 * * 1` | Drift | Sender den ugentlige driftsoversigt til administratorerne. |
| `/api/cron/timesheet-reminder` | `0 12 * * 5` | Enterprise | Påminder om aflevering af timesedlen. |
| `/api/cron/timesheet-autopilot` | `0 21 * * *` | Tid | Fører sikre tidsseddelforslag for i dag og i går for brugere med autoføring slået til, i hver af deres organisationer. Kun regler og historik, ingen AI. |
| `/api/cron/vacation-year-rollover` | `30 4 * * *` | Enterprise | Håndterer udløbne ferieår uden overførsel. |
| `/api/cron/period-closing` | `45 4 * * *` | Enterprise | Opgør senest afsluttede måned eller kvartal. |
| `/api/cron/monthly-summary` | `0 9 1 * *` | Rapporter | Opsummerer månedens fakturaer og klippekort. |
| `/api/cron/vacation-accrual` | `15 4 1 * *` | Enterprise | Bogfører ferieoptjening for den foregående måned. |

### Compliance forecast (#513)

`compliance-forecast` runs Friday at 06:00 Europe/Copenhagen and checks the
following Monday–Sunday against recorded time and fixed work plans. Each day
gets its own rolling window; the highest projected average is reported, so
hours leaving the reference period later in the week cannot hide an earlier
breach. It uses
the organization's rolling 4/12-month reference period, neutral absence and
the existing 45/48-hour thresholds. Rest below 12 hours warns (below 11 hours
is a projected breach). Disabled rules and self-schedulers are excluded.
The notification bus sends to the employee and their managers, including
Teams when configured, independently of manager digest settings. A successful
weekly forecast is recorded in `org_audit_logs` to suppress repeated runs;
concurrent runs serialize using a PostgreSQL advisory lock. Failed delivery
leaves the forecast retryable; a partial delivery can repeat successful channels
on retry. No schema migration is required.

The forecast follows the engine's ISO-week denominator and the work-plan
module's existing rules for holidays, deviations and whole-day absence.
Open-ended absence is only known through today. The message is advisory and
does not prevent changing a plan or recording time.

### Genforsøg af webhookleveringer

- **Backoff:** næste forsøg ligger tidligst 1, 5, 30, 120 og derefter 360 min efter forrige fejl (`scheduled_for`). En fejlet levering kan derfor stå urørt i lang tid uden at cron'en er gået i stå.
- **Claim:** hver kørsel tager højst 50 forfaldne leveringer med `FOR UPDATE SKIP LOCKED` og skubber `scheduled_for` 15 min frem som lease, så overlappende kørsler ikke leverer de samme rækker. Leveringerne sendes 5 ad gangen.
- **SSRF-værn:** redirects følges ikke (3xx tæller som fejl), og fejler DNS-opslaget af webhook-URL'en, afvises leveringen. Svar-body læses højst 16 KB inden for timeouten.

### Webhook Cleanup

Sletter gamle webhook delivery logs (succesfulde: 30 dage, fejlede: 90 dage)
og `timer_events` ældre end 30 dage.

Sletter også cronjobbenes egen log (`cron_job_logs`) ældre end
`CRON_LOG_RETENTION_DAYS` (standard 90 dage, mindst 62, så tavshedstjekket for
det månedlige job stadig ser sidste kørsel). Adminsidens cronoversigt
(`getCronJobsOverview`) kigger ikke længere tilbage end samme grænse og slår
op i indexet `cron_job_logs_job_name_started_at_idx` (migration 0166, #1367).
Et job uden kørsel i vinduet vises som "Ingen kørsel i N dage", ikke "Aldrig
kørt": ældre kørsler er slettet, så oversigten kan ikke se, om jobbet nogensinde
har kørt.

Forespørgselsplanen (EXPLAIN ANALYZE, PostgreSQL 18, 40 job med kørsel hvert
15. minut i 90 dage, ca. 345.000 rækker): seneste kørsel pr. job er en
`Index Scan Backward` og 24-timerstallene en `Bitmap Index Scan`, begge på
`cron_job_logs_job_name_started_at_idx`, uden sekventiel scanning (0,35 ms).
Før #1367 lavede oversigten sekventielle scanninger af hele tabellen (ca. 90 ms
på 296.000 rækker). Databasetesten `src/lib/admin/__tests__/cron-overview.dbtest.ts`
fejler, hvis planen ikke bruger indexet; `CRON_OVERVIEW_EXPLAIN=1` udskriver
planen.


## Fejlfinding

### Test et endpoint manuelt:

```bash
curl -v -H "Authorization: Bearer $CRON_SECRET" https://timetrack.dk/api/cron/calendar-sync
```

### Forventet response:

```json
{
  "success": true,
  "timestamp": "2026-02-15T12:00:00.000Z",
  "results": { ... }
}
```

### Fejl responses:

- `401 Unauthorized` - Forkert eller manglende CRON_SECRET
- `500 Internal Server Error` - Se server logs for detaljer

### Tjek cron container logs:

```bash
docker logs <cron-container-id> --tail 50
```
