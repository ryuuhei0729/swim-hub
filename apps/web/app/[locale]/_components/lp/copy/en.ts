import type { LpCopy } from "./types";

export const en: LpCopy = {
  meta: {
    title: "SwimHub – Swim records for you and your team, all in one app",
    shareTitle: "Swim records for you and your team, all in one app | SwimHub",
    description:
      "SwimHub is the time-tracking app for competitive swimmers and teams. Log every rep in practice and every split on race day. Enter times for your whole team, scan handwritten time sheets, set goals, connect an AI assistant and sync your calendar.",
    ogLocale: "en_US",
    image: "/lp/img/en/og.jpg",
  },
  skip: "Skip the animations and go to features",
  topAria: "SwimHub – back to top",
  mainNavAria: "Main",
  footerNavAria: "Footer",
  languageAria: "Language",
  nav: { race: "Races", practice: "Practices", price: "Pricing", more: "More features" },
  login: "Log in",
  start: "Start for free",
  store: {
    url: "https://apps.apple.com/app/swimhub/id6756808731",
    badge: "/lp/img/en/app-store.svg",
    alt: "Download on the App Store",
  },
  googlePlay: {
    badge: "/lp/img/en/google-play.png",
    aria: "Google Play (coming soon)",
    soon: "Coming soon",
  },
  intro: {
    aria: "What is SwimHub",
    title: ["Swim records for you", "and your team,", "all in one app."],
    lead: [
      "Log practices and races, enter times for your swimmers,",
      "and collect meet entries in one place.",
      "Get started in seconds,",
      "on your phone or in your browser.",
    ],
    practice: {
      title: ["Every rep", "of every practice."],
      lead: [
        ["Distance, reps, interval, stroke and tags."],
        ["Your fastest and average times", "are worked out for you."],
      ],
      aria: "Practice details. Tapping a set in the list shows the time for each rep, the average for each set, and the overall fastest and average times",
    },
    race: {
      title: ["Every race,", "down to the splits."],
      lead: [
        ["Event, course and split times."],
        ["Laps and the gap to your best", "are worked out for you."],
      ],
      aria: "Race details. Tapping an event in the list shows the time, the difference from the personal best, and the splits and laps by distance",
    },
  },
  race: {
    title: "How it works: logging a race",
    beats: [
      "Enter splits as you watch the race.",
      "Lap times are calculated for you.",
      "Your best times update, too.",
    ],
    lane: "Lane 4",
    event: "50m freestyle",
  },
  log: {
    title: "How it works: logging a practice",
    first: {
      text: ["Just log the sets", "you want to track."],
      note: [
        "There’s no need to enter the whole workout. Leave out the warm-up, drills and cool-down, and record only the sets where you want to see your times improve.",
      ],
    },
    fields: [
      [null, "Enter the"],
      ["tag", "tag,"],
      ["st", "stroke,"],
      ["ds", "distance,"],
      ["reps", "reps,"],
      ["sets", "sets"],
      ["sec", "and interval."],
    ],
    fieldsNote: "All it takes is a few taps.",
    typing: ["From the second rep on,", "just type “78”", "to enter 47.8."],
    typingNote:
      "If your first rep was 48.2, the “4” is already filled in for the next one, and the decimal point is added for you.",
  },
  relay: {
    title: "For teams: logging for your swimmers",
    first: ["Coaches and managers", "can enter times for everyone."],
    second: "Save the whole group at once.",
    third: {
      text: ["Times sync to", "each swimmer’s account."],
      note: ["What you enter for the team", "is kept in each swimmer’s own practice log."],
    },
  },
  scan: {
    badge: "Separate app",
    beats: [
      {
        text: ["Times on paper? No problem."],
        note: ["SwimHub Scanner is a separate app", "that turns handwritten time sheets into data."],
      },
      {
        text: ["Just take a photo."],
        note: ["Open SwimHub Scanner", "and photograph the sheet with your phone."],
      },
      {
        text: ["AI reads the handwriting."],
        note: ["Names and times are laid out in a table,", "with averages already calculated."],
      },
      {
        text: ["Then send it straight", "to SwimHub."],
        note: ["Import the results", "into your team’s practice or your own."],
      },
    ],
    link: "See SwimHub Scanner",
  },
  features: {
    title: "More features",
    list: {
      title: ["Filter your times", "and see your progress."],
      body: "Filter practices by tag and races by event. Your past times line up by date, so you can see your personal bests and how much you dropped at each meet.",
    },
    goal: {
      title: ["Know exactly how far", "you are from your goal."],
      body: "Pick a meet and a target time to see the gap to your best and the days left. Along the way, set milestones of three kinds.",
      kinds: [
        ["Practice time", "6 × 50m, 3 sets, averaging 33.50"],
        ["Interval", "8 × 100m on 1:30"],
        ["Custom", "Anything you like, such as 5 bench presses at 60 kg"],
      ],
    },
    ai: {
      title: ["Use SwimHub", "from your favorite", "AI assistant."],
      body: "Connect Claude or ChatGPT to SwimHub through MCP. Ask how your times have changed, or log a practice just by describing it.",
    },
    calendar: {
      title: ["In sync with the calendar", "you already use."],
      body: "Practices and competitions sync automatically to Google Calendar and the calendar on your iPhone.",
    },
    team: {
      title: ["Attendance and entries,", "sorted as a team."],
      body: "Members answer for each practice or meet whether they’ll be there. Admins can enter everyone’s entries in one go.",
    },
  },
  price: {
    title: ["Free", "to get started."],
    free: "Includes records and team features, with up to 3 splits per race and 18 times per practice log.",
    perMonth: "/month",
    premium:
      "Unlimited times, plus video uploads. ¥5,000 if you pay yearly. Your first 7 days are free.",
    details: "See pricing details",
  },
  end: {
    title: ["Your times are", "yours for life."],
    body: "Change teams or coaches, and your records stay with you. You don’t need a team to start.",
    platforms: "Available on iPhone and in your browser. The Android app is on its way.",
  },
  footer: {
    pricing: "Pricing",
    terms: "Terms of Service",
    privacy: "Privacy Policy",
    about: "About",
  },

  demo: {
    img: {
      board: "/lp/img/en/board.webp",
      clip: "/lp/img/en/clip.webp",
      sheet: "/lp/img/en/sheet.webp",
    },
    practices: { morning: "Morning practice", afternoon: "Afternoon practice", joint: "Joint practice" },
    pools: { city: "City Pool", center: "Aquatic Center", county: "County Pool" },
    meets: {
      spring: "Spring Open",
      city: "City Meet",
      sprint: "Sprint Meet",
      winter: "Winter Open",
      autumn: "Fall Open",
      summer: "Summer Champs",
      summerTrial: "Summer Open",
    },
    tags: { goalSet: "Goal Set", endurance: "Endurance", sprint: "Sprint", technique: "Technique" },
    cells: { morning: "AM swim", afternoon: "PM swim", spring: "Meet", summer: "Meet" },
    focus: ["Reach further with the right hand", "Time the kick with the pull", "Keep the hips high"],
    raceNote: "Went out easy. Held my stroke rate all the way through the second 50.",
    endurance: "Back-half endurance",
    benchPress: "Bench press 60 kg × 5",
    swimmers: ["Sam Carter", "Maya Brooks", "Leo Turner"],
    team: ["Adams", "Baker", "Clark", "Evans", "Hayes", "Moore"],
    entrants: ["Noah Adams", "Ella Baker", "Ruby Clark"],
    captions: {
      typed: "You type",
      auto: "Filled in for you",
      raceList: "Competitions",
      bestTimes: "Best times",
      screenOf: "{name}’s screen",
    },
    chat: {
      title: "AI app",
      linked: "Connected to SwimHub",
      ask: "How much faster have I gotten in the 100m freestyle this past year?",
      askTool: "View event progress",
      answer:
        "You’ve dropped <b>2.40 seconds</b>, from a best of <b>1:00.74</b> a year ago to <b>58.34</b>. Your latest meet alone accounted for 0.68 of that.",
      log: "Log this morning’s practice: 4 × 50m on 2:00. Times were 29.8, 29.9, 30.1 and 29.7.",
      logTool: "Add practice log",
      logged: "Done. I added 4 × 50m to your June 18 morning practice. Your average was 29.88.",
    },
    scanner: {
      scan: "Analyze",
      scanning: "Analyzing image...",
      wait: "Please wait",
      scanningTitle: "Analyzing",
      menu: "Menu Info",
      menuItems: ["Distance: 50m", "Reps: 6", "Sets: 1", "Interval: 1min 30s"],
      results: "Results",
      name: "Name",
      stroke: "Stroke",
      rep: "{n}",
      average: "Avg",
      addSwimmer: "+ Add Swimmer",
      send: "Send to SwimHub",
      sendHint: "Choose a team or your own practice in SwimHub and save it",
      exportTitle: "Export",
      exportImage: "Export as Image",
    },
  },
};
