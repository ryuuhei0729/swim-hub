import { formatDate, type SupportedLocale } from "@apps/shared/utils/date";

/**
 * LP の端末に映すアプリの画面の文言。
 *
 * アプリの翻訳 (packages/shared/messages) と日付の書式 (formatDate) から直接引く。変えるのは、数が1のときの単数形 (one) だけ。
 * アプリに無いもの (選手名・大会名などの作り話と、別アプリの SwimHub Scanner の画面) は、各言語の Demo (ja.ts など) に置く。
 */

/** 画面に出てくる日付。js/ では ISO の日付で書き、ここで言語ごとの表記にする */
const DATES = [
  "2026-06-20", "2026-06-21", "2026-06-23", "2026-06-25", "2026-06-28", "2026-06-30",
  "2026-06-18", "2026-06-16", "2026-06-14", "2026-06-13", "2026-06-11", "2026-06-09", "2026-06-04",
  "2026-05-28", "2026-05-21", "2026-05-17", "2026-05-14", "2026-05-07", "2026-04-30", "2026-04-26",
  "2026-02-21", "2025-11-23", "2025-08-24", "2025-06-08", "2024-08-25",
  "2026-07-31", "2026-08-10", "2026-08-23",
] as const;
const YEARS = [2026, 2025, 2024];

const SINGULAR: Record<string, string> = { sets: "set", Sätze: "Satz", Serien: "Serie" };

type Params = Record<string, string | number>;

export function buildAppText(messages: Record<string, unknown>, locale: SupportedLocale) {
  const raw = (key: string): unknown => {
    const value = key
      .split(".")
      .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages);
    if (value === undefined) throw new Error(`LP: messages に ${key} がありません (${locale})`);
    return value;
  };
  /** 渡さなかった {値} はそのまま残る (js/ が動かしながら入れる) */
  const m = (key: string, params: Params = {}) =>
    String(raw(key)).replace(/\{(\w+)\}/g, (all, name: string) => String(params[name] ?? all));
  // アプリの翻訳は単数形を分けておらず、1セットが「1 sets」「1 Sätze」になる。LP では単数形で見せる
  const one = (text: string) =>
    text.replace(/\b1 (sets|Sätze|Serien)(?![a-z])/, (_, unit: string) => `1 ${SINGULAR[unit]}`);
  const upTo = (n: number, key: string) => Array.from({ length: n }, (_, i) => m(key, { n: i + 1 }));

  return {
    back: m("common.back"),
    cancel: m("common.cancel"),
    save: m("common.save"),
    saved: m("common.savedToast"),
    weekdays: raw("common.datePicker.weekdays") as string[],
    /** d 日、md 月日、w 曜日、num 数字の年月日、long 年月日、ym 年月 */
    dates: Object.fromEntries(
      DATES.map((iso) => [
        iso,
        {
          d: formatDate(iso, "dayNumber", locale),
          md: formatDate(iso, "monthDayNumeric", locale),
          w: formatDate(iso, "weekdayShort", locale),
          num: formatDate(iso, "numeric", locale),
          long: formatDate(iso, "long", locale),
          ym: formatDate(iso, "yearMonth", locale),
        },
      ]),
    ) as Record<string, { d: string; md: string; w: string; num: string; long: string; ym: string }>,
    years: Object.fromEntries(YEARS.map((year) => [year, m("recordMobile.list.year", { year })])),

    /** 種目。アプリの一覧と入力画面は、ja だけ「自由形」、ほかの言語は「Fr」 */
    strokes: {
      Fr: m("practice.styleAbbrev.Fr"),
      Br: m("practice.styleAbbrev.Br"),
      Ba: m("practice.styleAbbrev.Ba"),
      Fly: m("practice.styleAbbrev.Fly"),
      IM: m("practice.styleAbbrev.IM"),
    },
    tabs: {
      home: m("navigation.mobile.tabs.home"),
      practices: m("navigation.mobile.tabs.practices"),
      competitions: m("navigation.mobile.tabs.competitions"),
      teams: m("navigation.mobile.tabs.teams"),
      goals: m("navigation.mobile.tabs.goals"),
    },

    list: {
      more: m("recordMobile.list.more"),
      average: m("practice.list.average"),
      long: m("recordMobile.list.poolLongAbbrev"),
      short: m("recordMobile.list.poolShortAbbrev"),
      all: m("recordMobile.list.all"),
      relay: m("recordMobile.list.relayOnly"),
      best: m("recordMobile.list.personalBest"),
      first: m("recordMobile.bestBadge.first"),
    },

    practice: {
      log: m("dashboard.dayDetail.entryTypeLabel.practiceLog"),
      content: m("practice.modal.content"),
      time: m("practice.modal.time"),
      sets: upTo(3, "practice.modal.setLabel"),
      reps: upTo(6, "practice.modal.repLabel"),
      setAverage: m("practice.modal.setAverage"),
      fastest: m("practice.modal.overallFastest"),
      average: m("practice.modal.overallAverage"),
    },

    race: {
      competition: m("dashboard.dayDetail.entryTypeCompetition"),
      long: m("dashboard.competition.poolTypeLong"),
      event: m("dashboard.dayDetail.recordStyleLabel"),
      time: m("dashboard.dayDetail.recordTimeLabel"),
      personalBest: m("recordMobile.bestBadge.personalBest"),
      byDistance: m("recordMobile.lapTime.raceLapTab"),
      allLap: m("recordMobile.lapTime.allLapTab"),
      distance: m("recordMobile.lapTime.distanceHeader"),
      split: m("recordMobile.lapTime.splitTimeHeader"),
      note: m("dashboard.dayDetail.recordMemoLabel"),
      add: m("dashboard.dayDetail.addRecord"),
    },

    goals: {
      focus: m("focusPoints.title"),
      create: m("goals.page.createButton"),
      diff: m("goals.list.diffFromBest"),
      detail: m("navigation.mobile.titles.goalDetail"),
      long: m("common.poolTypeLong"),
      target: m("goals.detail.targetTime"),
      days: m("goals.detail.daysLeft", { days: 64 }),
      seconds: m("goals.detail.remainingSeconds", { seconds: "0.84" }),
      best: m("goals.detail.currentBest"),
      milestones: m("goals.detail.milestoneSection"),
      add: m("goals.detail.milestoneAdd"),
      ratio: m("goals.detail.milestoneRatio"),
      goalSet: m("goals.milestoneSummary.repsTimeWithSets", { distance: 50, reps: 6, sets: 3, time: "33.50" }),
      interval: m("goals.milestoneSummary.set", { distance: 100, reps: 8, circle: `1'30"` }),
      achieved: m("goals.milestone.achievedBadge"),
      deadline: m("goals.milestone.deadlineLabel"),
      achievedOn: m("goals.milestone.achievedDateLabel"),
      undo: m("goals.milestone.markIncomplete"),
      complete: m("goals.milestone.markComplete"),
    },

    team: {
      attendance: m("teams.mobile.tabAttendance"),
      statuses: [
        m("teams.mobile.attendanceStatusPresent"),
        m("teams.mobile.attendanceStatusAbsent"),
        m("teams.mobile.attendanceStatusOther"),
      ],
      entries: m("teams.mobile.entryBulk.pageTitle"),
      entriesLead: m("teams.mobile.entryBulk.description"),
      addSwimmer: m("teams.mobile.entryBulk.addMemberButton"),
      event1: m("competition.entry.styleNumber", { index: 1 }),
      memo: m("teams.mobile.entryBulk.memoLabel"),
      memoHint: m("teams.mobile.entryBulk.memoPlaceholder"),
      entryTime: m("teams.mobile.entryBulk.timeLabel"),
      useBest: m("teams.mobile.entryBulk.prefillButton"),
      best: m("forms.recordLog.bestTimeLabel"),
      saveAll: m("teams.mobile.entryBulk.saveButton"),
    },

    calendar: {
      title: m("account.mobile.rows.calendar"),
      connected: m("settings.googleCalendar.connectedBadge"),
      google: m("settings.googleCalendar.title"),
      ios: m("settings.iosCalendar.title"),
      practices: m("settings.googleCalendar.connected.syncPracticesLabel"),
      competitions: m("settings.googleCalendar.connected.syncCompetitionsLabel"),
    },

    /** 練習の入力 (個人と代理入力) */
    form: {
      title: m("navigation.mobile.titles.practiceCreate"),
      tabs: [m("forms.practice.tabs.practice"), m("forms.practice.tabs.log")],
      menu1: m("practice.details.menuNumber", { n: 1 }),
      addMenu: m("forms.practiceLog.addMenu"),
      tags: m("practice.form.tagsLabel"),
      addTag: m("common.tag.addTag"),
      stroke: m("practice.form.styleLabel"),
      distance: m("practice.form.distanceLabel"),
      other: m("forms.practiceMenu.distanceOther"),
      reps: m("practice.form.repsLabel"),
      sets: m("practice.form.setsLabel"),
      min: m("practice.form.circleMinLabel"),
      sec: m("practice.form.circleSecLabel"),
      times: m("practice.details.timeLabel"),
      enterTimes: m("practice.form.inputTimes"),
      back: m("forms.tabModal.back"),
      saveClose: m("forms.tabModal.saveAndClose"),
    },
    input: {
      header: m("navigation.mobile.titles.practiceTimeInput"),
      title: m("practice.form.timeInputTitle"),
      lead: m("practice.form.timeInputSubtitle", { setCount: 2, repCount: 3 }),
      sets: [1, 2].map((setNumber) => m("practice.form.setNumberLabel", { setNumber })),
      /** {avg} と {count} は打った分だけ変わる */
      setAverage: m("practice.form.setAverageDetail"),
      average: m("practice.form.overallAverage"),
      fastest: m("practice.form.fastest"),
      none: m("practice.form.noInput"),
      next: m("practice.form.timeInputNext"),
      done: m("practice.form.timeInputDone"),
    },
    proxy: {
      header: m("teamsAdmin.practiceLog.pageTitle"),
      title: m("teamsAdmin.practiceLog.titleAdd"),
      lead: m("teamsAdmin.practiceLog.subtitle"),
      members: m("teamsAdmin.practiceLog.participantsSection"),
      select: m("teamsAdmin.practiceLog.selectUsersButton"),
      selected: m("teamsAdmin.practiceLog.selectedCount", { count: 3 }),
      summary: one(m("teamsAdmin.practiceLog.timeInputSummary", { sets: 1, reps: 3, total: 3 })),
      save: m("teamsAdmin.practiceLog.saveButton"),
    },

    /** 大会の入力 */
    raceForm: {
      header: m("navigation.mobile.titles.competitionInfo"),
      tabs: [m("forms.competition.tabs.competition"), m("forms.competition.tabs.entry"), m("forms.competition.tabs.record")],
      record1: m("recordMobile.form.recordNumber", { n: 1 }),
      add: m("forms.recordLog.addRecord"),
      best: m("forms.recordLog.bestTimeLong"),
      event: m("recordMobile.form.styleLabel"),
      measure: m("timerHandoff.form.measureButton"),
      time: m("recordMobile.form.timeLabel"),
      reaction: m("recordMobile.form.reactionTimeLabel"),
      reactionHint: m("recordMobile.form.reactionTimePlaceholder"),
      relay: m("forms.recordLog.relayLabel"),
      split: m("recordMobile.form.splitTimeLabel"),
      add25: m("recordMobile.form.addEvery25m"),
      add50: m("recordMobile.form.addEvery50m"),
      addOne: m("recordMobile.form.addButton"),
      memo: m("recordMobile.form.memoLabel"),
      memoHint: m("recordMobile.form.memoPlaceholder"),
    },

    /** SwimHub Scanner から SwimHub へ取り込む画面 */
    handoff: {
      header: m("scannerHandoff.pageTitle"),
      title: m("scannerHandoff.summaryTitle"),
      menu: one(m("scannerHandoff.summaryMenu", { distance: 50, repCount: 6, setCount: 1 })),
      circle: m("practiceLogTemplates.circleFormat", { circle: "1:30" }),
      swimmers: m("scannerHandoff.summarySwimmers", { count: 6 }),
      date: m("scannerHandoff.dateLabel"),
      team: m("scannerHandoff.importToTeam"),
      teamHint: m("scannerHandoff.importToTeamHint"),
      self: m("scannerHandoff.importToSelf"),
      selfHint: m("scannerHandoff.importToSelfHint"),
      next: m("scannerHandoff.nextStepHint"),
    },
  };
}

export type AppText = ReturnType<typeof buildAppText>;
