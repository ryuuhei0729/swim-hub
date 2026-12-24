import type { LpCopy } from "./types";

export const de: LpCopy = {
  meta: {
    title: "SwimHub – Alle Schwimmzeiten, allein oder im Team, in einer App",
    shareTitle: "Alle Schwimmzeiten, allein oder im Team, in einer App | SwimHub",
    description:
      "SwimHub ist die App für Wettkampfschwimmer und Teams. Im Training jede Wiederholung, im Wettkampf jede Zwischenzeit. Mit Eingabe fürs ganze Team, Erkennung handgeschriebener Zeitenlisten, Zielen, KI-Anbindung und Kalendersynchronisierung.",
    ogLocale: "de_DE",
    image: "/lp/img/de/og.jpg",
  },
  skip: "Animationen überspringen und zu den Funktionen springen",
  topAria: "SwimHub – zum Seitenanfang",
  mainNavAria: "Hauptnavigation",
  footerNavAria: "Fußzeile",
  languageAria: "Sprache",
  nav: { race: "Wettkampf", practice: "Training", price: "Preise", more: "Weitere Funktionen" },
  login: "Anmelden",
  start: "Kostenlos starten",
  store: {
    url: "https://apps.apple.com/app/swimhub/id6756808731",
    badge: "/lp/img/de/app-store.svg",
    alt: "Laden im App Store",
  },
  googlePlay: {
    badge: "/lp/img/de/google-play.png",
    aria: "Google Play (demnächst)",
    soon: "Demnächst",
  },
  intro: {
    aria: "Was ist SwimHub",
    title: ["Alle Schwimmzeiten,", "allein oder im Team,", "in einer App."],
    lead: [
      "Training, Wettkämpfe, Eingabe fürs Team",
      "und Wettkampfmeldungen an einem Ort.",
      "Auf dem Smartphone oder im Browser",
      "sofort startklar.",
    ],
    practice: {
      title: ["Im Training", "jede Wiederholung."],
      lead: [
        ["Distanz, Wiederholungen, Abgangszeit,", "Schwimmart und Tags."],
        ["Bestwert und Durchschnitt", "berechnet die App."],
      ],
      aria: "Trainingsdetails. Ein Tipp auf eine Serie in der Liste zeigt die Zeit jeder Wiederholung, den Durchschnitt je Satz sowie die schnellste Zeit und den Gesamtdurchschnitt",
    },
    race: {
      title: ["Im Wettkampf", "jede Zwischenzeit."],
      lead: [
        ["Disziplin, Bahnlänge und Zwischenzeiten."],
        ["Bahnzeiten und den Abstand zur Bestzeit", "berechnet die App."],
      ],
      aria: "Wettkampfdetails. Ein Tipp auf eine Disziplin in der Liste zeigt die Zeit, den Abstand zur Bestzeit sowie Zwischen- und Bahnzeiten nach Distanz",
    },
  },
  race: {
    title: "So geht’s: ein Rennen erfassen",
    beats: [
      "Zwischenzeiten live beim Zuschauen eingeben.",
      "Bahnzeiten werden automatisch berechnet.",
      "Auch die Bestzeiten sind sofort aktuell.",
    ],
    lane: "Bahn 4",
    event: "50 m Freistil",
  },
  log: {
    title: "So geht’s: ein Training erfassen",
    first: {
      text: ["Nur das erfassen,", "was zählt."],
      note: [
        "Sie müssen nicht das ganze Training eintragen. Einschwimmen, Technikübungen und Ausschwimmen können Sie weglassen. Halten Sie nur die Serien fest, bei denen Sie Ihre Entwicklung sehen möchten.",
      ],
    },
    fields: [
      ["tag", "Tag,"],
      ["st", "Schwimmart,"],
      ["ds", "Distanz,"],
      ["reps", "Wiederholungen,"],
      ["sets", "Sätze"],
      ["sec", "und Abgangszeit"],
      [null, "eingeben."],
    ],
    fieldsNote: "Alles mit wenigen Fingertipps.",
    typing: ["Ab der 2. Wiederholung", "einfach „78“ tippen,", "schon steht da 47.8."],
    typingNote:
      "War die erste Zeit 48.2, ist die „4“ bei der nächsten schon eingetragen. Auch der Punkt wird automatisch gesetzt.",
  },
  relay: {
    title: "Für Teams: Zeiten für andere eingeben",
    first: ["Trainer und Betreuer", "geben die Zeiten für alle ein."],
    second: "Einmal speichern, alle erfasst.",
    third: {
      text: ["Die Zeiten landen automatisch", "im Konto jedes Schwimmers."],
      note: ["Was Sie für das Team eingeben, steht", "im Trainingsprotokoll jedes Schwimmers."],
    },
  },
  scan: {
    badge: "Separate App",
    beats: [
      {
        text: ["Zeiten auf Papier? Kein Problem."],
        note: ["SwimHub Scanner ist eine separate App,", "die handgeschriebene Zeitenlisten digitalisiert."],
      },
      {
        text: ["Ein Foto genügt."],
        note: ["SwimHub Scanner öffnen", "und die Liste mit dem Smartphone fotografieren."],
      },
      {
        text: ["Die KI liest die Handschrift."],
        note: ["Namen und Zeiten stehen in einer Tabelle,", "die Durchschnitte sind schon berechnet."],
      },
      {
        text: ["Und direkt weiter", "an SwimHub."],
        note: ["Die Ergebnisse lassen sich ins Teamtraining", "oder ins eigene Training übernehmen."],
      },
    ],
    link: "SwimHub Scanner ansehen",
  },
  features: {
    title: "Weitere Funktionen",
    list: {
      title: ["Filtern und", "Fortschritte sehen."],
      body: "Trainings nach Tag, Wettkämpfe nach Disziplin filtern: Ihre Zeiten stehen nach Datum sortiert untereinander. So sehen Sie Ihre Bestzeiten und wie viel Sie sich bei jedem Wettkampf verbessert haben.",
    },
    goal: {
      title: ["Wie viele Sekunden", "fehlen noch zum Ziel?"],
      body: "Wettkampf und Zielzeit festlegen, und schon sehen Sie den Abstand zur Bestzeit und die verbleibenden Tage. Für den Weg dorthin gibt es drei Arten von Meilensteinen.",
      kinds: [
        ["Trainingszeit", "6 × 50 m, 3 Sätze, im Schnitt 33.50"],
        ["Abgangszeit", "8 × 100 m, Abgang 1:30"],
        ["Eigenes Ziel", "ganz frei, z. B. 5 × 60 kg Bankdrücken"],
      ],
    },
    ai: {
      title: ["SwimHub direkt", "im KI-Assistenten", "nutzen."],
      body: "Verbinden Sie Claude oder ChatGPT über MCP mit SwimHub. Fragen Sie nach der Entwicklung Ihrer Zeiten oder tragen Sie ein Training ein, indem Sie es einfach beschreiben.",
    },
    calendar: {
      title: ["Synchron mit", "Ihrem Kalender."],
      body: "Trainings und Wettkämpfe werden automatisch mit Google Kalender und dem Kalender auf Ihrem iPhone synchronisiert.",
    },
    team: {
      title: ["Anwesenheit und", "Meldungen im Griff."],
      body: "Mitglieder sagen für jeden Termin zu oder ab. Admins tragen die Wettkampfmeldungen für alle auf einmal ein.",
    },
  },
  price: {
    title: ["Kostenlos", "loslegen."],
    free: "Zeiten erfassen und Teamfunktionen nutzen. Bis zu 3 Zwischenzeiten pro Rennen und 18 Zeiten pro Trainingsprotokoll.",
    perMonth: "/Monat",
    premium:
      "Unbegrenzt viele Zeiten, dazu Video-Uploads. Bei jährlicher Zahlung ¥5.000. Die ersten 7 Tage sind kostenlos.",
    details: "Preisdetails ansehen",
  },
  end: {
    title: ["Ihre Zeiten", "gehören Ihnen."],
    body: "Auch wenn Team oder Trainer wechseln, bleiben Ihre Zeiten bei Ihnen. Sie können auch ganz ohne Team starten.",
    platforms: "Für iPhone und im Browser verfügbar. Die Android-App ist in Vorbereitung.",
  },
  footer: {
    pricing: "Preise",
    terms: "Nutzungsbedingungen",
    privacy: "Datenschutzerklärung",
    about: "Über uns",
  },

  demo: {
    img: {
      board: "/lp/img/de/board.webp",
      clip: "/lp/img/de/clip.webp",
      sheet: "/lp/img/de/sheet.webp",
    },
    practices: { morning: "Frühtraining", afternoon: "Abendtraining", joint: "Teamtraining" },
    pools: { city: "Stadtbad", center: "Schwimmhalle", county: "Nordbad" },
    meets: {
      spring: "Frühjahrs-Cup",
      city: "Stadt-Cup",
      sprint: "Sprint-Cup",
      winter: "Winter-Cup",
      autumn: "Herbst-Cup",
      summer: "Sommerfinale",
      summerTrial: "Sommer-Cup",
    },
    tags: { goalSet: "Goal Set", endurance: "Ausdauer", sprint: "Sprint", technique: "Technik" },
    cells: { morning: "Training", afternoon: "Training", spring: "Cup", summer: "Cup" },
    focus: ["Rechte Hand weiter vorn eintauchen", "Beinschlag und Zug abstimmen", "Hüfte hoch halten"],
    raceNote: "Locker angeschwommen. Auf den zweiten 50 m die Frequenz gehalten.",
    endurance: "Ausdauer hintenraus",
    benchPress: "Bankdrücken 60 kg × 5",
    swimmers: ["Jonas Weber", "Lena Hoffmann", "Paul Richter"],
    team: ["Becker", "Braun", "Fischer", "Krüger", "Schäfer", "Vogel"],
    entrants: ["Finn Becker", "Mia Braun", "Emma Fischer"],
    captions: {
      typed: "Selbst getippt",
      auto: "Automatisch ergänzt",
      raceList: "Wettkämpfe",
      bestTimes: "Bestzeiten",
      screenOf: "Ansicht von {name}",
    },
    chat: {
      title: "KI-App",
      linked: "Mit SwimHub verbunden",
      ask: "Wie viel schneller bin ich in den letzten 12 Monaten über 100 m Freistil geworden?",
      askTool: "Zeitenentwicklung ansehen",
      answer:
        "Ihre Bestzeit ist von <b>1:00.74</b> auf <b>58.34</b> gefallen, Sie sind also <b>2.40 Sekunden</b> schneller. Davon 0.68 allein beim letzten Wettkampf.",
      log: "Trag das Frühtraining von heute ein: 4 × 50 m, Abgang 2:00. Zeiten: 29.8, 29.9, 30.1 und 29.7.",
      logTool: "Trainingsprotokoll anlegen",
      logged: "4 × 50 m sind im Frühtraining vom 18. Juni eingetragen. Der Durchschnitt liegt bei 29.88.",
    },
    scanner: {
      scan: "Analysieren",
      scanning: "Bild wird analysiert...",
      wait: "Bitte warten",
      scanningTitle: "Analyse läuft",
      menu: "Menü-Info",
      menuItems: ["Distanz: 50 m", "Wdh.: 6", "Sätze: 1", "Intervall: 1 min 30 s"],
      results: "Ergebnisse",
      name: "Name",
      stroke: "Art",
      rep: "{n}",
      average: "Schnitt",
      addSwimmer: "+ Schwimmer hinzufügen",
      send: "An SwimHub senden",
      sendHint: "Wähle in SwimHub ein Team oder dein eigenes Training und speichere es",
      exportTitle: "Exportieren",
      exportImage: "Als Bild exportieren",
    },
  },
};
