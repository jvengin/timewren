/**
 * Anonymiserede fixture-dage til AI-spiket (#1355). Alt er syntetisk: ingen
 * rigtige kunder, personer eller kalendere. Fem fiktive freelancere à 10
 * dage = 50 dage, genereret deterministisk fra et frø, så målingen kan
 * gentages og sammenlignes på tværs af modeller.
 *
 * Hver begivenhed har en facitliste (truthProjectId). Typerne afspejler de
 * signaler, autopiloten har i virkeligheden:
 *   history   - titlen er ført før på samme projekt
 *   name      - titlen nævner projekt eller kunde
 *   semantic  - titlen handler om projektets indhold uden at nævne det
 *   personal  - privat aftale; facit er intet projekt
 */
import type {
  AutopilotEvent,
  AutopilotProject,
  HistoryEntry,
} from "@/lib/autopilot/score";

export type EventKind = "history" | "name" | "semantic" | "personal";

export interface FixtureEvent extends AutopilotEvent {
  kind: EventKind;
  truthProjectId: string | null;
}

export interface FixtureDay {
  persona: string;
  date: string;
  events: FixtureEvent[];
  projects: AutopilotProject[];
  clients: { id: string; name: string }[];
  history: HistoryEntry[];
}

interface ProjectSeed {
  name: string;
  client: string;
  /** Titler der er ført før (historik) */
  recurring: string[];
  /** Titler om indholdet uden navne (kræver forståelse) */
  semantic: string[];
}

const PERSONAS: { name: string; projects: ProjectSeed[] }[] = [
  {
    name: "webudvikler",
    projects: [
      {
        name: "Webshop",
        client: "Bageriet Solsikke",
        recurring: ["Ugentligt statusmøde webshop", "Deploy og test"],
        semantic: [
          "Gennemgang af betalingsflow og fragtsatser",
          "Produktbilleder til kagekategorien",
          "Fejl i kurven ved rabatkoder",
        ],
      },
      {
        name: "Ny hjemmeside",
        client: "Tømrer Holm",
        recurring: ["Sparring om forside"],
        semantic: [
          "Referencecases med tagrenovering",
          "Kontaktformular og tilbudsforespørgsler",
        ],
      },
      {
        name: "Drift og support",
        client: "Advokathuset Nord",
        recurring: ["Månedlig opdatering af plugins"],
        semantic: ["Backup fejlede i nat", "SSL-certifikat udløber"],
      },
      {
        name: "Medlemsportal",
        client: "Roklubben Fjord",
        recurring: ["Bestyrelsesmøde portal"],
        semantic: ["Login for nye medlemmer", "Bådbooking i weekenden"],
      },
    ],
  },
  {
    name: "grafiker",
    projects: [
      {
        name: "Ny visuel identitet",
        client: "Café Lærke",
        recurring: ["Logoskitser runde 2"],
        semantic: ["Farvepalet og typografi", "Skiltning til facaden"],
      },
      {
        name: "Årsrapport",
        client: "Fonden for Grøn Omstilling",
        recurring: ["Opsætning af årsrapport"],
        semantic: ["Infografik over CO2-tal", "Korrektur på regnskabssider"],
      },
      {
        name: "Messestand",
        client: "Maskinfabrikken Øst",
        recurring: ["Statusmøde messe"],
        semantic: ["Rollups og bannere til Herning", "Brochure til standen"],
      },
    ],
  },
  {
    name: "konsulent",
    projects: [
      {
        name: "Digital strategi",
        client: "Kommunens Kulturforvaltning",
        recurring: ["Styregruppemøde"],
        semantic: [
          "Interview med biblioteksledere",
          "Kortlægning af nuværende systemer",
        ],
      },
      {
        name: "Procesoptimering",
        client: "VVS Jensen",
        recurring: ["Opfølgning med værkfører"],
        semantic: ["Gennemgang af ordreflow fra tilbud til faktura"],
      },
      {
        name: "Ledertræning",
        client: "Revisionsfirmaet Klar",
        recurring: ["Workshop dag 2"],
        semantic: ["Forberede øvelser om feedbackkultur"],
      },
    ],
  },
  {
    name: "tekstforfatter",
    projects: [
      {
        name: "Nyhedsbrev",
        client: "Vinhandel Druen",
        recurring: ["Nyhedsbrev uge"],
        semantic: ["Tekst om julevine og smagekasser"],
      },
      {
        name: "SEO-tekster",
        client: "Cykelsmeden",
        recurring: ["Søgeordsanalyse"],
        semantic: [
          "Kategoritekst til elcykler",
          "Guide til vinterservice af cyklen",
        ],
      },
      {
        name: "Kampagne",
        client: "Svømmeklubben Bølgen",
        recurring: ["Kampagnemøde"],
        semantic: ["Plakattekst til sommersvømning"],
      },
    ],
  },
  {
    name: "app-udvikler",
    projects: [
      {
        name: "Booking-app",
        client: "Frisør Klip",
        recurring: ["Daily standup", "Sprint review"],
        semantic: [
          "Push-notifikationer ved aflysning",
          "Kalendervisning af ledige tider",
        ],
      },
      {
        name: "Lagerapp",
        client: "Grossisten Midt",
        recurring: ["Ugemøde lager"],
        semantic: [
          "Stregkodescanning på Android",
          "Synk af lagerstatus offline",
        ],
      },
      {
        name: "Intern platform",
        client: "Egen virksomhed",
        recurring: ["Bogføring"],
        semantic: ["Opdatere afhængigheder i CI"],
      },
    ],
  },
];

const PERSONAL = [
  "Tandlæge",
  "Frokost med Sofie",
  "Hente børn",
  "Træning",
  "Frisør",
  "Bilen til syn",
];

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rand: () => number, items: T[]): T {
  return items[Math.floor(rand() * items.length)];
}

export function buildFixtureDays(seed = 1355): FixtureDay[] {
  const rand = mulberry32(seed);
  const days: FixtureDay[] = [];

  PERSONAS.forEach((persona, pi) => {
    const clients = [...new Set(persona.projects.map((p) => p.client))].map(
      (name, i) => ({ id: `c${pi}-${i}`, name }),
    );
    const clientId = (name: string) =>
      clients.find((c) => c.name === name)?.id ?? null;
    const projects: AutopilotProject[] = persona.projects.map((p, i) => ({
      id: `p${pi}-${i}`,
      name: p.name,
      clientId: clientId(p.client),
      clientName: p.client,
    }));
    // Historik: hver tilbagevendende titel er ført 3 gange på sit projekt
    const history: HistoryEntry[] = persona.projects.flatMap((p, i) =>
      p.recurring.flatMap((title) =>
        Array.from({ length: 3 }, () => ({
          description: title,
          projectId: projects[i].id,
          clientId: projects[i].clientId,
        })),
      ),
    );

    for (let d = 0; d < 10; d++) {
      const date = `2026-11-${String(2 + d).padStart(2, "0")}`;
      const count = 4 + Math.floor(rand() * 4);
      const events: FixtureEvent[] = [];
      let hour = 8;
      for (let e = 0; e < count; e++) {
        const r = rand();
        const kind: EventKind =
          r < 0.3
            ? "history"
            : r < 0.5
              ? "name"
              : r < 0.85
                ? "semantic"
                : "personal";
        const pIdx = Math.floor(rand() * persona.projects.length);
        const seedP = persona.projects[pIdx];
        let title: string;
        let truth: string | null = projects[pIdx].id;
        if (kind === "history") title = pick(rand, seedP.recurring);
        else if (kind === "name")
          title =
            rand() < 0.5
              ? `${pick(rand, ["Møde om", "Opfølgning", "Afklaring"])} ${seedP.name.toLowerCase()}`
              : `${pick(rand, ["Opkald", "Møde med", "Mail til"])} ${seedP.client}`;
        else if (kind === "semantic") title = pick(rand, seedP.semantic);
        else {
          title = pick(rand, PERSONAL);
          truth = null;
        }
        const minutes = pick(rand, [30, 45, 60, 90, 120]);
        const start = new Date(
          `${date}T${String(hour).padStart(2, "0")}:00:00Z`,
        );
        const end = new Date(start.getTime() + minutes * 60_000);
        hour += Math.ceil(minutes / 60);
        events.push({
          id: `${persona.name}-${d}-${e}`,
          title,
          start,
          end,
          kind,
          truthProjectId: truth,
        });
      }
      days.push({
        persona: persona.name,
        date,
        events,
        projects,
        clients,
        history,
      });
    }
  });
  return days;
}

/** Sætninger til "Skriv hvad du lavede" (time-entry-parser) med facit */
export interface ParserFixture {
  text: string;
  hours: number | null;
  /** Indeks i personaens klientliste, eller null */
  client: string | null;
}

export function buildParserFixtures(): {
  clients: { id: string; name: string }[];
  projects: { id: string; name: string; clientId: string | null }[];
  cases: ParserFixture[];
} {
  const clients = [
    { id: "k-bager", name: "Bageriet Solsikke" },
    { id: "k-holm", name: "Tømrer Holm" },
    { id: "k-advokat", name: "Advokathuset Nord" },
    { id: "k-ro", name: "Roklubben Fjord" },
  ];
  const projects = [
    { id: "pr-shop", name: "Webshop", clientId: "k-bager" },
    { id: "pr-web", name: "Ny hjemmeside", clientId: "k-holm" },
    { id: "pr-drift", name: "Drift og support", clientId: "k-advokat" },
  ];
  const cases: ParserFixture[] = [
    {
      text: "ringede til bageriet om kurven, et kvarter",
      hours: 0.25,
      client: "k-bager",
    },
    { text: "to timer på forsiden til Holm", hours: 2, client: "k-holm" },
    {
      text: "halvanden time med plugins hos advokaterne",
      hours: 1.5,
      client: "k-advokat",
    },
    { text: "møde med roklubben 45 min", hours: 0.75, client: "k-ro" },
    {
      text: "rettede fejl i webshoppen i 3 timer",
      hours: 3,
      client: "k-bager",
    },
    { text: "intern planlægning en halv time", hours: 0.5, client: null },
    { text: "tilbud til tømreren, 20 minutter", hours: 0.33, client: "k-holm" },
    {
      text: "backup-problemer for Advokathuset Nord fra 9 til 11",
      hours: 2,
      client: "k-advokat",
    },
    {
      text: "svarede på mails fra bestyrelsen i roklubben et kvarter",
      hours: 0.25,
      client: "k-ro",
    },
    {
      text: "brugte formiddagen på at lære nyt framework",
      hours: null,
      client: null,
    },
    {
      text: "produktbilleder til kagerne, 1 time og 15 min",
      hours: 1.25,
      client: "k-bager",
    },
    {
      text: "telefonmøde med Holm om referencer, en time",
      hours: 1,
      client: "k-holm",
    },
    {
      text: "opdaterede wordpress for advokaten, 30 min",
      hours: 0.5,
      client: "k-advokat",
    },
    {
      text: "bådbooking-modulet i to en halv time",
      hours: 2.5,
      client: "k-ro",
    },
    { text: "bogføring og fakturaer en time", hours: 1, client: null },
    {
      text: "rabatkoder i solsikkes shop 40 min",
      hours: 0.67,
      client: "k-bager",
    },
    {
      text: "kontaktformular hos tømrer holm hele eftermiddagen",
      hours: null,
      client: "k-holm",
    },
    {
      text: "ssl-certifikat fornyet for advokathuset, 10 minutter",
      hours: 0.17,
      client: "k-advokat",
    },
    {
      text: "login-fejl for nye roere, halvanden time",
      hours: 1.5,
      client: "k-ro",
    },
    { text: "kursus i tilgængelighed 3 timer", hours: 3, client: null },
  ];
  return { clients, projects, cases };
}

/** Opgaver til categorizer med facit-projekt */
export interface CategorizerFixture {
  title: string;
  description?: string;
  truthProjectId: string | null;
}

export function buildCategorizerFixtures(): CategorizerFixture[] {
  return [
    { title: "Kurven regner moms forkert", truthProjectId: "pr-shop" },
    {
      title: "Nye billeder af rugbrød på forsiden af shoppen",
      truthProjectId: "pr-shop",
    },
    { title: "Fragtpriser til Bornholm", truthProjectId: "pr-shop" },
    { title: "Referencer med tagprojekter", truthProjectId: "pr-web" },
    { title: "Tilbudsformular sender ikke mail", truthProjectId: "pr-web" },
    {
      title: "Forside-hero skal have nyt foto af værkstedet",
      truthProjectId: "pr-web",
    },
    { title: "Plugins er forældede", truthProjectId: "pr-drift" },
    { title: "Natlig backup fejler", truthProjectId: "pr-drift" },
    { title: "Certifikat udløber om 7 dage", truthProjectId: "pr-drift" },
    { title: "Opdatere PHP-version på serveren", truthProjectId: "pr-drift" },
    { title: "Rabatkode JUL25 virker ikke", truthProjectId: "pr-shop" },
    { title: "Galleri over færdige tage", truthProjectId: "pr-web" },
    { title: "Ring til revisor om moms", truthProjectId: null },
    { title: "Køb ny skærm", truthProjectId: null },
    { title: "Kagekategori mangler sortering", truthProjectId: "pr-shop" },
  ];
}
