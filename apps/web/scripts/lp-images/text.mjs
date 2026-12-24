/** 日本語の画像に焼き込まれた文字の、ほかの言語での書き換え。選手名は copy/<言語>.ts の demo.swimmers / demo.team と同じにする */
export const FONTS = {
  en: { hand: "Zen Kurenaido", print: "Inter" },
  de: { hand: "Zen Kurenaido", print: "Inter" },
  zh: { hand: "LXGW WenKai TC", print: "Noto Sans SC" },
  // Nanum Pen Script は字面が小さいので大きくする
  ko: { hand: "Nanum Pen Script", print: "Noto Sans KR", scale: 1.32 },
};

export const TEXT = {
  en: {
    board: { title: "AM practice", date: "6/20 (Sat)" },
    clip: {
      title: "6/13 (Sat)  Practice notes",
      menu: `50m × 3    1'30"    Fr`,
      name: "Name",
      reps: ["Rep 1", "Rep 2", "Rep 3"],
    },
    sheet: {
      title: "Time Sheet",
      reps: "reps",
      sets: "sets",
      interval: "interval",
      date: "Date",
      name: "Name",
      stroke: "Stroke",
    },
  },
  zh: {
    board: { title: "晨练", date: "6/20 周六" },
    clip: {
      title: "6/13（周六）　训练笔记",
      menu: `50m × 3趟    1'30"    Fr`,
      name: "姓名",
      reps: ["第1趟", "第2趟", "第3趟"],
    },
    sheet: {
      title: "成绩记录表",
      reps: "趟",
      sets: "组",
      interval: "间隔",
      date: "日期",
      name: "姓名",
      stroke: "泳姿",
    },
  },
  ko: {
    board: { title: "오전 연습", date: "6/20 (토)" },
    clip: {
      title: "6/13 (토)  연습 메모",
      menu: `50m × 3개    1'30"    Fr`,
      name: "이름",
      reps: ["1번째", "2번째", "3번째"],
    },
    sheet: {
      title: "팀 기록표",
      reps: "개",
      sets: "세트",
      interval: "사이클",
      date: "날짜",
      name: "이름",
      stroke: "영법",
    },
  },
  de: {
    board: {
      title: "Frühtraining",
      date: "Sa. 20.6.",
      rows: ["Ein", "Technik", "Beine", "Haupt", "Aus"],
    },
    clip: {
      title: "Sa. 13.6.  Trainingsnotizen",
      menu: `50m × 3    1'30"    Fr`,
      name: "Name",
      reps: ["Wdh. 1", "Wdh. 2", "Wdh. 3"],
    },
    sheet: {
      title: "Zeitenliste",
      reps: "Wdh.",
      sets: "Sätze",
      interval: "Abgang",
      date: "Datum",
      day: "14.6.",
      name: "Name",
      stroke: "Art",
    },
  },
};
