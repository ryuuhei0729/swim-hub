import type { LpCopy } from "./types";

export const zh: LpCopy = {
  meta: {
    title: "SwimHub 无论个人还是团队，游泳成绩管理一个应用就够",
    shareTitle: "无论个人还是团队，游泳成绩管理一个应用就够。｜SwimHub",
    description:
      "SwimHub 是面向竞技游泳运动员和团队的成绩管理应用。训练成绩记到每一趟，比赛成绩记到每个分段，并支持团队代录入、手写记录表识别、目标管理、AI 助手连接和日历同步。",
    ogLocale: "zh_CN",
    image: "/lp/img/zh/og.jpg",
  },
  skip: "跳过演示，直接查看功能",
  topAria: "SwimHub 返回顶部",
  mainNavAria: "主导航",
  footerNavAria: "页脚导航",
  languageAria: "语言",
  nav: { race: "比赛记录", practice: "训练记录", price: "价格", more: "更多功能" },
  login: "登录",
  start: "免费开始",
  store: {
    url: "https://apps.apple.com/app/swimhub/id6756808731",
    badge: "/lp/img/zh/app-store.svg",
    alt: "在 App Store 下载",
  },
  googlePlay: {
    badge: "/lp/img/zh/google-play.png",
    aria: "Google Play（即将推出）",
    soon: "即将推出",
  },
  intro: {
    aria: "什么是 SwimHub",
    title: ["无论个人还是团队，", "游泳成绩管理，", "一个应用就够。"],
    lead: [
      "训练记录、比赛记录、代录入，",
      "还有比赛报名，统一管理。",
      "手机、浏览器都能用，",
      "马上就能开始。",
    ],
    practice: {
      title: ["训练成绩，", "每一趟都有记录。"],
      lead: [["距离、趟数、出发间隔、泳姿、标签。"], ["最快成绩和平均成绩自动算好。"]],
      aria: "训练详情界面。在列表中点按训练内容，即可查看每一趟的成绩、每组平均，以及整体最快和平均成绩",
    },
    race: {
      title: ["比赛成绩，", "细到每个分段。"],
      lead: [["项目、泳池长度、分段成绩。"], ["每段用时，以及与个人最好成绩的差距，", "都会自动算好。"]],
      aria: "比赛详情界面。在列表中点按项目，即可查看成绩、与个人最好成绩的差距，以及各距离的分段成绩和每段用时",
    },
  },
  race: {
    title: "比赛成绩录入演示",
    beats: ["边看比赛，边记分段成绩。", "每段用时自动计算。", "最佳成绩表也会自动更新。"],
    lane: "第4泳道",
    event: "50米自由泳",
  },
  log: {
    title: "训练成绩录入演示",
    first: {
      text: ["只记录", "你想追踪的训练。"],
      note: [
        "不必把整堂训练都录进去。热身、放松和分解练习可以略过，只记录想看到成绩变化的主项就好。",
      ],
    },
    fields: [
      [null, "填写"],
      ["tag", "标签、"],
      ["st", "泳姿、"],
      ["ds", "距离、"],
      ["reps", "趟数、"],
      ["sets", "组数"],
      ["sec", "和出发间隔。"],
    ],
    fieldsNote: "点几下就能填好。",
    typing: ["从第2趟开始，", "只需输入“78”，", "就是47.8秒。"],
    typingNote: "如果第1趟是48.2秒，第2趟会先填好十位的“4”，小数点也会自动加上。",
  },
  relay: {
    title: "团队管理：代录入演示",
    first: ["教练或队务", "可以代队员录入成绩。"],
    second: "全队成绩，一次保存。",
    third: {
      text: ["成绩自动同步到", "每位队员的账号。"],
      note: ["代为录入的成绩，", "会保存为每位队员自己的训练记录。"],
    },
  },
  scan: {
    badge: "独立应用",
    beats: [
      {
        text: ["写在纸上的成绩也没问题。"],
        note: ["SwimHub Scanner 是一款独立应用，", "专门把手写记录表变成数据。"],
      },
      {
        text: ["拍张照就行。"],
        note: ["打开 SwimHub Scanner，", "用手机拍下记录表。"],
      },
      {
        text: ["手写数字，交给 AI 识别。"],
        note: ["姓名和成绩自动整理成表格，", "平均成绩也会算好。"],
      },
      {
        text: ["直接送进 SwimHub ", "的训练记录。"],
        note: ["把结果发送到 SwimHub，", "即可导入团队或自己的训练。"],
      },
    ],
    link: "了解 SwimHub Scanner",
  },
  features: {
    title: "更多功能",
    list: {
      title: ["筛选一下，", "进步一目了然。"],
      body: "训练按标签筛选，比赛按项目筛选。过去的成绩按日期排列，个人最好成绩和每次比赛提高了多少，一眼就能看清。",
    },
    goal: {
      title: ["离目标", "还差几秒？"],
      body: "设定比赛和目标成绩后，就能看到与最好成绩的差距和剩余天数。途中的阶段目标有三种形式可选。",
      kinds: [
        ["训练成绩", "50m × 6趟 × 3组，平均33.50秒"],
        ["出发间隔", "100m × 8趟，1分30秒包干"],
        ["自定义", "卧推60kg × 5次等，自由设定"],
      ],
    },
    ai: {
      title: ["在常用的 AI 里，", "直接使用 ", "SwimHub。"],
      body: "通过 MCP，把你平时用的 Claude 或 ChatGPT 连接到 SwimHub。可以询问成绩的变化，也可以用一句话记录训练。",
    },
    calendar: {
      title: ["与你常用的日历", "保持同步。"],
      body: "训练和比赛会自动同步到 Google 日历和 iPhone 日历。",
    },
    team: {
      title: ["出勤和报名，", "全队一起搞定。"],
      body: "队员可以逐项回复是否出席，管理员则可以一次性录入全队的报名。",
    },
  },
  price: {
    title: ["免费", "就能开始。"],
    free: "记录功能和团队功能都能使用。每条比赛记录最多3个分段成绩，每条训练日志最多18个成绩。",
    perMonth: "/月",
    premium: "成绩数量不限，还能保存视频。年付¥5,000，首次使用可免费试用7天。",
    details: "查看价格详情",
  },
  end: {
    title: ["你的成绩，", "永远属于你。"],
    body: "即使换了队伍或教练，记录也会一直跟着你。没有团队，一个人也能开始。",
    platforms: "支持 iPhone 应用和浏览器。Android 版正在筹备中。",
  },
  footer: { pricing: "价格方案", terms: "使用条款", privacy: "隐私政策", about: "关于我们" },

  demo: {
    img: {
      board: "/lp/img/zh/board.webp",
      clip: "/lp/img/zh/clip.webp",
      sheet: "/lp/img/zh/sheet.webp",
    },
    practices: { morning: "晨练", afternoon: "下午训练", joint: "联合训练" },
    pools: { city: "市游泳馆", center: "市体育中心", county: "省游泳馆" },
    meets: {
      spring: "春季测试赛",
      city: "市级公开赛",
      sprint: "春季短距离赛",
      winter: "冬季测试赛",
      autumn: "秋季测试赛",
      summer: "夏季锦标赛",
      summerTrial: "夏季测试赛",
    },
    tags: { goalSet: "目标组", endurance: "耐力", sprint: "冲刺", technique: "技术" },
    cells: { morning: "晨练", afternoon: "下午练", spring: "春季赛", summer: "夏季赛" },
    focus: ["右手入水再往前伸", "打腿和划水的节奏要配合好", "髋部保持高位"],
    raceNote: "前半程游得很轻松，后50米也保持住了划频。",
    endurance: "后程耐力",
    benchPress: "卧推 60kg × 5次",
    swimmers: ["李泽宇", "王思涵", "陈嘉豪"],
    team: ["李浩", "周宁", "张悦", "陈晨", "林涛", "赵磊"],
    entrants: ["李浩", "周宁", "张悦"],
    captions: {
      typed: "手动输入",
      auto: "自动填入",
      raceList: "比赛列表",
      bestTimes: "最佳成绩",
      screenOf: "{name}的界面",
    },
    chat: {
      title: "AI 应用",
      linked: "已连接 SwimHub",
      ask: "我的100米自由泳，这一年快了多少？",
      askTool: "查看项目成绩变化",
      answer:
        "个人最好成绩从一年前的 <b>1:00.74</b> 提高到 <b>58.34</b>，快了<b>2.40秒</b>。其中最近一场比赛就提高了0.68秒。",
      log: "帮我记一下今天的晨练。50米4趟，2分钟包干，成绩是29.8、29.9、30.1、29.7。",
      logTool: "添加训练日志",
      logged: "已在6月18日的晨练中记录 50m × 4趟，平均成绩为29.88秒。",
    },
    scanner: {
      scan: "解析",
      scanning: "正在解析图片...",
      wait: "请稍候",
      scanningTitle: "解析中",
      menu: "菜单信息",
      menuItems: ["距离: 50m", "次数: 6 次", "组数: 1 组", "间隔: 1 分 30 秒"],
      results: "结果",
      name: "姓名",
      stroke: "泳姿",
      rep: "{n}",
      average: "平均",
      addSwimmer: "+ 添加泳者",
      send: "发送到 SwimHub",
      sendHint: "在 SwimHub 中选择团队或自己的练习并保存",
      exportTitle: "导出",
      exportImage: "导出为图片",
    },
  },
};
