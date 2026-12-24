import type { LpCopy } from "./types";

export const ja: LpCopy = {
  meta: {
    title: "SwimHub 個人でもチームでも、水泳の記録管理をこれひとつで",
    shareTitle: "個人でもチームでも、水泳の記録管理をこれひとつで。｜SwimHub",
    description:
      "SwimHubは、競泳選手とチームのためのタイム管理アプリです。練習は1本ごとに、大会はラップまで。チームの代理入力、手書きの記録表の読み取り、目標、AI連携、カレンダー同期にも対応。",
    ogLocale: "ja_JP",
    image: "/lp/img/og.jpg",
  },
  skip: "場面をとばして機能一覧を見る",
  topAria: "SwimHub トップへ",
  mainNavAria: "メイン",
  footerNavAria: "フッター",
  languageAria: "言語",
  nav: { race: "大会記録", practice: "練習記録", price: "料金", more: "その他の機能" },
  login: "ログイン",
  start: "無料ではじめる",
  store: {
    url: "https://apps.apple.com/jp/app/swimhub/id6756808731/",
    badge: "/lp/img/app-store-ja.svg",
    alt: "App Store からダウンロード",
  },
  googlePlay: {
    badge: "/badges/google-play-ja.png",
    aria: "Google Play（近日公開）",
    soon: "Coming soon",
  },
  intro: {
    aria: "SwimHubとは",
    title: ["個人でもチームでも、", "水泳の記録管理を", "これひとつで。"],
    lead: [
      "練習記録・大会記録・代理入力、",
      "エントリー収集までまとめて管理。",
      "スマホでもブラウザでも、",
      "すぐに始められます。",
    ],
    practice: {
      title: ["練習のタイムも、", "1本ずつ全て管理。"],
      lead: [["距離、本数、サークル、種目、タグ。"], ["最速や平均は自動で計算します。"]],
      aria: "練習の詳細画面。一覧でメニューを押すと、1本ごとのタイムと、セットごとの平均、全体の最速と平均が出る",
    },
    race: {
      title: ["大会のタイムは、", "ラップまで。"],
      lead: [["種目、水路、途中タイム。"], ["ラップタイムやベストとの差も", "自動で計算します。"]],
      aria: "大会の詳細画面。一覧で種目を押すと、タイムとベストとの差、距離ごとの途中タイムとラップが出る",
    },
  },
  race: {
    title: "大会記録の入力イメージ",
    beats: [
      "泳ぎを見ながら、通過タイムを入力。",
      "ラップタイムは自動で計算。",
      "ベストタイム表も自動で更新。",
    ],
    lane: "4レーン",
    event: "50m 自由形",
  },
  log: {
    title: "練習記録の入力イメージ",
    first: {
      text: ["記録するのは、", "追いたい練習だけ。"],
      note: [
        "メニューを全部入力する必要はありません。アップやダウン、ドリルは省いて、タイムの変化を追いたいメニューだけを記録するのがおすすめです。",
      ],
    },
    fields: [
      ["tag", "タグ、"],
      ["st", "種目、"],
      ["ds", "距離、"],
      ["reps", "本数、"],
      ["sets", "セット数、"],
      ["sec", "サークル"],
      [null, "を入力。"],
    ],
    fieldsNote: "どれも、タップで入力できます。",
    typing: ["2本目以降は", "「78」と打つだけで、", "47.8秒に。"],
    typingNote:
      "1本目が48.2秒なら、2本目には十の位の「4」が先に入り、小数点も自動で付きます。",
  },
  relay: {
    title: "チーム管理：代理入力のイメージ",
    first: ["コーチやマネージャーが", "代理で記録を入力。"],
    second: "まとめて、ひとつの保存で。",
    third: {
      text: ["記録は、各選手の", "アカウントと同期。"],
      note: ["代理で入力した記録が、", "選手それぞれの練習記録として残ります。"],
    },
  },
  scan: {
    badge: "別アプリ",
    beats: [
      {
        text: ["紙に書いた記録でも。"],
        note: ["手書きの記録表をデータにする、", "SwimHubとは別の専用アプリです。"],
      },
      {
        text: ["撮るだけでいい。"],
        note: ["SwimHub Scannerを開いて、", "スマホで記録表を撮ります。"],
      },
      {
        text: ["手書きの数字を、AIが読み取る。"],
        note: ["選手の名前とタイムが表になり、", "平均も自動で計算されます。"],
      },
      {
        text: ["そのまま、", "SwimHubの練習記録へ。"],
        note: ["結果をSwimHubに送って、", "チームや自分の練習に取り込めます。"],
      },
    ],
    link: "SwimHub Scannerを見る",
  },
  features: {
    title: "その他の機能",
    list: {
      title: ["絞り込むと、", "成長が見える。"],
      body: "練習はタグで、大会は種目で。過去のタイムが日付順に並び、自己ベストと、大会ごとに縮めたタイムがひと目でわかります。",
    },
    goal: {
      title: ["目標まで、", "あと何秒か。"],
      body: "大会と目標タイムを決めると、ベストとの差と残り日数が出ます。そこまでの途中の目標は、3つの形から選べます。",
      kinds: [
        ["練習タイム", "50m × 6本 × 3セットを平均33秒50で"],
        ["サークル", "100m × 8本を1分30秒サークルで"],
        ["カスタム", "ベンチプレス60kg × 5回など、自由に"],
      ],
    },
    ai: {
      title: ["使っているAIから、", "SwimHubに", "アクセス。"],
      body: "普段お使いのClaudeやChatGPTを、MCPでSwimHubにつなげます。記録の推移を聞くことも、話しかけて練習を登録することもできます。",
    },
    calendar: {
      title: ["普段使ってる", "カレンダーと同期。"],
      body: "GoogleカレンダーとiPhoneのカレンダーに、練習と大会を自動で同期します。",
    },
    team: {
      title: ["出欠もエントリーも、", "チームで。"],
      body: "メンバーは予定ごとに出欠を回答。管理者は、全員分のエントリーをまとめて登録できます。",
    },
  },
  price: {
    title: ["無料で、", "始められる。"],
    free: "記録もチーム機能も使えます。途中タイムは1記録に3個、練習タイムは1ログに18個まで。",
    perMonth: "／月",
    premium: "タイムの数が無制限に。動画も残せます。年払いは¥5,000。初回は7日間無料。",
    details: "料金の詳細を見る",
  },
  end: {
    title: ["記録は、ずっと", "あなたのもの。"],
    body: "チームやコーチが変わっても、自分の記録として残ります。ひとりでも始められます。",
    platforms: "iPhoneアプリとブラウザで使えます。Android版は準備中です。",
  },
  footer: {
    pricing: "料金プラン",
    terms: "利用規約",
    privacy: "プライバシーポリシー",
    about: "運営者情報",
  },

  demo: {
    img: { board: "/lp/img/board.webp", clip: "/lp/img/clip.webp", sheet: "/lp/img/sheet.webp" },
    practices: { morning: "朝練", afternoon: "午後練", joint: "合同練習" },
    pools: { city: "市民プール", center: "市民総合プール", county: "県立プール" },
    meets: {
      spring: "春季記録会",
      city: "市民記録会",
      sprint: "春の短距離大会",
      winter: "冬季記録会",
      autumn: "秋季記録会",
      summer: "夏季大会",
      summerTrial: "夏季記録会",
    },
    tags: { goalSet: "ゴールセット", endurance: "持久力", sprint: "スプリント", technique: "フォーム" },
    cells: { morning: "朝練", afternoon: "午後練", spring: "春季記録会", summer: "夏季記録会" },
    focus: ["右手の入水を遠くに", "キックとプルのタイミングを合わせる", "腰を浮かせる"],
    raceNote: "前半は楽に入れた。後半の50mは、テンポを落とさずに泳げた。",
    endurance: "後半の持久力",
    benchPress: "ベンチプレス 60kg × 5回",
    swimmers: ["佐藤陽太", "橋本美咲", "加藤奏太"],
    team: ["青木", "石田", "大野", "川村", "中西", "森下"],
    entrants: ["青木 凪", "石田 蒼", "大野 紬"],
    captions: {
      typed: "打った数字",
      auto: "自動で入る",
      raceList: "大会の一覧",
      bestTimes: "ベストタイム",
      screenOf: "{name}さんの画面",
    },
    chat: {
      title: "AIアプリ",
      linked: "SwimHub と連携中",
      ask: "100m自由形、この1年でどれくらい速くなった？",
      askTool: "種目の記録の推移を見る",
      answer:
        "1年前の自己ベスト <b>1:00.74</b> から <b>58.34</b> へ、<b>2.40秒</b>速くなりました。直近の大会でも0.68秒更新しています。",
      log: "今日の朝練を登録して。50mを4本、2分サークル。タイムは29.8、29.9、30.1、29.7。",
      logTool: "練習ログを登録する",
      logged: "6月18日の朝練に、50m × 4本を登録しました。平均は29.88秒です。",
    },
    scanner: {
      scan: "解析する",
      scanning: "画像を解析しています...",
      wait: "しばらくお待ちください",
      scanningTitle: "解析中",
      menu: "メニュー情報",
      menuItems: ["距離: 50m", "本数: 6本", "セット数: 1セット", "サークル: 1分30秒"],
      results: "解析結果",
      name: "名前",
      stroke: "種目",
      rep: "{n}本",
      average: "平均",
      addSwimmer: "+ 選手を追加",
      send: "SwimHub に送る",
      sendHint: "SwimHub でチームか自分の練習を選んで保存します",
      exportTitle: "エクスポート",
      exportImage: "画像として出力",
    },
  },
};
