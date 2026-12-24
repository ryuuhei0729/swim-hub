import type { LpCopy } from "./types";

export const ko: LpCopy = {
  meta: {
    title: "SwimHub 개인도 팀도, 수영 기록 관리는 이 앱 하나로",
    shareTitle: "개인도 팀도, 수영 기록 관리는 이 앱 하나로 | SwimHub",
    description:
      "SwimHub는 경영 선수와 팀을 위한 기록 관리 앱입니다. 연습은 한 개씩, 대회는 랩타임까지 남길 수 있습니다. 팀 대리 입력, 손글씨 기록표 인식, 목표 관리, AI 연동, 캘린더 동기화도 지원합니다.",
    ogLocale: "ko_KR",
    image: "/lp/img/ko/og.jpg",
  },
  skip: "애니메이션을 건너뛰고 기능 보기",
  topAria: "SwimHub 맨 위로",
  mainNavAria: "메인",
  footerNavAria: "푸터",
  languageAria: "언어",
  nav: { race: "대회 기록", practice: "연습 기록", price: "요금", more: "더 많은 기능" },
  login: "로그인",
  start: "무료로 시작하기",
  store: {
    url: "https://apps.apple.com/app/swimhub/id6756808731",
    badge: "/lp/img/ko/app-store.svg",
    alt: "App Store에서 다운로드",
  },
  googlePlay: {
    badge: "/lp/img/ko/google-play.png",
    aria: "Google Play (출시 예정)",
    soon: "출시 예정",
  },
  intro: {
    aria: "SwimHub 소개",
    title: ["개인도 팀도,", "수영 기록 관리는", "이 앱 하나로."],
    lead: [
      "연습 기록과 대회 기록, 대리 입력,",
      "대회 엔트리까지 한곳에서 관리하세요.",
      "스마트폰에서도 브라우저에서도",
      "바로 시작할 수 있습니다.",
    ],
    practice: {
      title: ["연습 기록도", "하나하나 빠짐없이."],
      lead: [["거리, 횟수, 사이클, 종목, 태그."], ["최고 기록과 평균은", "자동으로 계산됩니다."]],
      aria: "연습 상세 화면. 목록에서 메뉴를 누르면 한 개마다의 기록과 세트별 평균, 전체 최고 기록과 평균이 표시됩니다",
    },
    race: {
      title: ["대회 기록은", "랩타임까지."],
      lead: [["종목, 수영장 길이, 스플릿 기록."], ["랩타임과 베스트와의 차이도", "자동으로 계산됩니다."]],
      aria: "대회 상세 화면. 목록에서 종목을 누르면 기록과 베스트와의 차이, 거리별 스플릿 기록과 랩타임이 표시됩니다",
    },
  },
  race: {
    title: "대회 기록, 이렇게 입력해요",
    beats: [
      "경기를 보면서 스플릿 기록을 입력.",
      "랩타임은 자동으로 계산.",
      "베스트 타임표도 자동으로 업데이트.",
    ],
    lane: "4레인",
    event: "50m 자유형",
  },
  log: {
    title: "연습 기록, 이렇게 입력해요",
    first: {
      text: ["변화를 보고 싶은", "연습만 기록하세요."],
      note: [
        "메뉴를 전부 입력할 필요는 없습니다. 웜업과 쿨다운, 드릴은 빼고, 기록의 변화를 보고 싶은 메뉴만 남겨 보세요.",
      ],
    },
    fields: [
      ["tag", "태그,"],
      ["st", "종목,"],
      ["ds", "거리,"],
      ["reps", "횟수,"],
      ["sets", "세트 수,"],
      ["sec", "사이클을"],
      [null, "입력."],
    ],
    fieldsNote: "모두 탭 몇 번이면 됩니다.",
    typing: ["두 번째부터는", "‘78’만 누르면", "47.8초로."],
    typingNote:
      "첫 번째가 48.2초였다면 두 번째에는 십의 자리 ‘4’가 미리 입력되고, 소수점도 자동으로 찍힙니다.",
  },
  relay: {
    title: "팀 관리: 대리 입력, 이렇게 해요",
    first: ["코치나 매니저가", "선수 대신 기록을 입력."],
    second: "모두의 기록을 한 번에 저장.",
    third: {
      text: ["기록은 각 선수의", "계정과 동기화."],
      note: ["대신 입력한 기록이", "선수 각자의 연습 기록으로 남습니다."],
    },
  },
  scan: {
    badge: "별도 앱",
    beats: [
      {
        text: ["종이에 적은 기록도 괜찮아요."],
        note: ["손으로 쓴 기록표를 데이터로 바꿔 주는,", "SwimHub와는 별도의 전용 앱입니다."],
      },
      {
        text: ["찍기만 하면 끝."],
        note: ["SwimHub Scanner를 열고", "스마트폰으로 기록표를 찍으세요."],
      },
      {
        text: ["손으로 쓴 숫자를 AI가 읽습니다."],
        note: ["선수 이름과 기록이 표로 정리되고,", "평균도 자동으로 계산됩니다."],
      },
      {
        text: ["그대로 SwimHub의", "연습 기록으로."],
        note: ["결과를 SwimHub로 보내", "팀이나 내 연습으로 가져올 수 있습니다."],
      },
    ],
    link: "SwimHub Scanner 보기",
  },
  features: {
    title: "더 많은 기능",
    list: {
      title: ["골라서 보면", "성장이 보입니다."],
      body: "연습은 태그로, 대회는 종목으로 골라 보세요. 지난 기록이 날짜순으로 정리되어, 개인 최고 기록과 대회마다 줄인 시간을 한눈에 볼 수 있습니다.",
    },
    goal: {
      title: ["목표까지", "앞으로 몇 초?"],
      body: "대회와 목표 기록을 정하면 베스트와의 차이와 남은 날짜가 표시됩니다. 그 사이의 중간 목표는 세 가지 형태에서 고를 수 있습니다.",
      kinds: [
        ["연습 기록", "50m × 6개 × 3세트, 평균 33초50"],
        ["사이클", "100m × 8개, 1분 30초 사이클"],
        ["직접 입력", "벤치프레스 60kg × 5회 등 자유롭게"],
      ],
    },
    ai: {
      title: ["평소 쓰는 AI에서", "SwimHub를", "바로 사용."],
      body: "평소 쓰는 Claude나 ChatGPT를 MCP로 SwimHub에 연결할 수 있습니다. 기록의 변화를 물어보거나, 말하듯이 연습을 등록해 보세요.",
    },
    calendar: {
      title: ["평소 쓰는 캘린더와", "동기화."],
      body: "Google 캘린더와 iPhone 캘린더에 연습과 대회가 자동으로 동기화됩니다.",
    },
    team: {
      title: ["출결도 엔트리도", "팀에서 한 번에."],
      body: "팀원은 일정마다 출결을 알리고, 관리자는 모두의 엔트리를 한꺼번에 등록할 수 있습니다.",
    },
  },
  price: {
    title: ["무료로", "시작할 수 있습니다."],
    free: "기록과 팀 기능을 모두 쓸 수 있습니다. 스플릿 기록은 기록당 3개, 연습 기록은 로그당 18개까지 입력할 수 있습니다.",
    perMonth: "/월",
    premium:
      "입력할 수 있는 기록 수에 제한이 없고, 동영상도 남길 수 있습니다. 연간 결제는 ¥5,000. 처음 7일은 무료입니다.",
    details: "요금 자세히 보기",
  },
  end: {
    title: ["기록은 언제까지나", "당신의 것."],
    body: "팀이나 코치가 바뀌어도 내 기록으로 계속 남습니다. 혼자서도 시작할 수 있습니다.",
    platforms: "iPhone 앱과 브라우저에서 사용할 수 있습니다. Android 버전은 준비 중입니다.",
  },
  footer: {
    pricing: "요금제",
    terms: "이용약관",
    privacy: "개인정보 처리방침",
    about: "운영자 정보",
  },

  demo: {
    img: {
      board: "/lp/img/ko/board.webp",
      clip: "/lp/img/ko/clip.webp",
      sheet: "/lp/img/ko/sheet.webp",
    },
    practices: { morning: "오전 연습", afternoon: "오후 연습", joint: "합동 연습" },
    pools: { city: "시민 수영장", center: "시립 수영장", county: "도립 수영장" },
    meets: {
      spring: "봄 기록회",
      city: "시민 기록회",
      sprint: "봄 스프린트 대회",
      winter: "겨울 기록회",
      autumn: "가을 기록회",
      summer: "여름 대회",
      summerTrial: "여름 기록회",
    },
    tags: { goalSet: "목표 세트", endurance: "지구력", sprint: "스프린트", technique: "폼" },
    cells: { morning: "오전연습", afternoon: "오후연습", spring: "기록회", summer: "기록회" },
    focus: ["오른손 입수를 더 멀리", "킥과 풀의 타이밍 맞추기", "골반을 높게 유지하기"],
    raceNote: "전반은 편하게 들어갔다. 후반 50m도 템포를 떨어뜨리지 않고 헤엄쳤다.",
    endurance: "후반 지구력",
    benchPress: "벤치프레스 60kg × 5회",
    swimmers: ["김민준", "이서연", "박지호"],
    team: ["김도윤", "이하린", "박시우", "최지안", "정유찬", "강다인"],
    entrants: ["김도윤", "이하린", "박시우"],
    captions: {
      typed: "직접 누른 숫자",
      auto: "자동으로 입력",
      raceList: "대회 목록",
      bestTimes: "베스트 타임",
      screenOf: "{name} 선수의 화면",
    },
    chat: {
      title: "AI 앱",
      linked: "SwimHub와 연동 중",
      ask: "나 자유형 100m, 최근 1년 동안 얼마나 빨라졌어?",
      askTool: "종목 기록 변화 보기",
      answer:
        "1년 전 개인 최고 기록 <b>1:00.74</b>에서 <b>58.34</b>로, <b>2.40초</b> 빨라졌습니다. 최근 대회에서도 0.68초를 줄였습니다.",
      log: "오늘 오전 연습 등록해 줘. 50m 4개, 2분 사이클. 기록은 29.8, 29.9, 30.1, 29.7.",
      logTool: "연습 로그 등록",
      logged: "6월 18일 오전 연습에 50m × 4개를 등록했습니다. 평균은 29.88초입니다.",
    },
    scanner: {
      scan: "분석",
      scanning: "이미지 분석 중...",
      wait: "잠시만 기다려 주세요",
      scanningTitle: "분석 중",
      menu: "메뉴 정보",
      menuItems: ["거리: 50m", "횟수: 6회", "세트: 1세트", "간격: 1분 30초"],
      results: "결과",
      name: "이름",
      stroke: "영법",
      rep: "{n}회",
      average: "평균",
      addSwimmer: "+ 선수 추가",
      send: "SwimHub로 보내기",
      sendHint: "SwimHub에서 팀 또는 내 연습을 선택해 저장합니다",
      exportTitle: "내보내기",
      exportImage: "이미지로 내보내기",
    },
  },
};
