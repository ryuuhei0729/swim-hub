-- ================================================
-- 審査用デモアカウントのサンプルデータを入れ直す (MCP ディレクトリ審査用)
--
-- 手順は docs/ops/mcp.md の「審査用デモアカウント」。何度流しても同じ状態になる。
-- 実行方法: Supabase Dashboard > SQL Editor、または psql。下の v_email の 1 行を書き換えて流す。
-- 初回 (作ったばかりのアカウント) だけ、v_initialize も true に書き換える。2 回目以降は false のまま。
--
-- 対象は auth.users のメールアドレス 1 件。次のどれかなら、何も変えずに例外で止まる。
--   - そのメールのユーザーが 1 件に決まらない (見つからない・重複)
--   - 保護者アカウント (team_memberships の role = 'guardian')
--   - チームに所属している (team_memberships に 1 行でもある。退会済みの行も含めて止める)
--   - 無料プランでない (user_subscriptions.plan が free 以外)
--   - v_initialize = false で、users.name が v_name ('SwimHub Demo') でない (メールの書き間違いの防止)
--   - v_initialize = true で、そのユーザーに記録・練習・目標・大会が 1 件でもある (初回は作ったばかりのアカウントにしか流せない)
--
-- 消す対象は user_id が対象ユーザーの個人の行 (team_id が NULL) だけ。
--   goals / records / practices / competitions。次の行も連鎖して消える。
--     milestones・milestone_achievements・split_times・record_split_limit_exemptions・relay_records・
--     practice_logs・practice_times・practice_log_time_limit_exemptions・practice_log_tags・record_feedbacks・entries
--     (練習・大会の画像は practices / competitions の image_paths 列なので行ごと消える。Storage のファイルは残る)
-- 同じ文脈で users のプロフィール (名前・性別・生年月日・オンボーディング済み) も既定値に戻す。
-- 練習タグ・テンプレート・チーム・購読・mcp_tool_calls・mcp_rate_limits・auth の行は触らない。
--
-- 日付は流した日 (日本時間) からの相対。created_at も各行の日付に合わせるので、
-- 直近の日付の行 (練習・達成したマイルストーン) は、流した週の週次利用レポートに数えられることがある。
-- 行 id は対象ユーザーの id から決まる固定値 (流し直しても同じ id)。
-- ================================================

DO $demo$
DECLARE
  v_email text := 'REPLACE_WITH_DEMO_EMAIL';  -- ★ ここだけ書き換える (審査用アカウントのメールアドレス)
  v_initialize boolean := false;  -- ★ 初回 (作ったばかりのアカウント) だけ true に書き換える
  v_name text := 'SwimHub Demo';
  v_birthday date := DATE '1998-04-01';  -- 成人 (13 歳未満の判定にも掛からない)

  v_user uuid;
  v_count integer;
  v_current_name text;
  v_today date := (now() AT TIME ZONE 'Asia/Tokyo')::date;
BEGIN
  -- 1. 対象の特定と中止の条件
  SELECT count(*) INTO v_count FROM auth.users WHERE lower(email) = lower(v_email);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'mcp-demo-reset: % に一致する auth.users が % 件 (1 件だけのときに進む)。何も変更していない', v_email, v_count;
  END IF;

  SELECT id INTO v_user FROM auth.users WHERE lower(email) = lower(v_email);

  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_user) THEN
    RAISE EXCEPTION 'mcp-demo-reset: public.users に行が無い。何も変更していない';
  END IF;

  IF public.is_guardian_user(v_user) THEN
    RAISE EXCEPTION 'mcp-demo-reset: 保護者アカウントなので中止。何も変更していない';
  END IF;

  IF EXISTS (SELECT 1 FROM public.team_memberships WHERE user_id = v_user) THEN
    RAISE EXCEPTION 'mcp-demo-reset: チームに所属しているので中止。何も変更していない';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.user_subscriptions WHERE id = v_user AND plan = 'free') THEN
    RAISE EXCEPTION 'mcp-demo-reset: 無料プランでないので中止。何も変更していない';
  END IF;

  -- 1b. メールの書き間違いの防止 (初回はフラグ + 空のアカウント、2 回目以降は名前がデモのもの)
  SELECT name INTO v_current_name FROM public.users WHERE id = v_user;
  IF v_initialize THEN
    -- 作ったばかりのアカウントは、トリガが名前にメールアドレスを入れ、オンボーディングが未済になる。
    -- そうでないアカウント (記録の無い一般の利用者を含む) には初回の入れ直しを流さない
    IF lower(coalesce(v_current_name, '')) <> lower(v_email)
       OR (SELECT onboarding_completed FROM public.users WHERE id = v_user) IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'mcp-demo-reset: v_initialize = true だが % は作ったばかりのアカウントではない (名前: %、オンボーディング済み: %)。別の利用者のメールを書き間違えていないか確かめる。初回はアカウントを作った直後 (ログインもオンボーディングもしていない状態) に流す。何も変更していない', v_email, v_current_name, (SELECT onboarding_completed FROM public.users WHERE id = v_user);
    END IF;
    IF EXISTS (SELECT 1 FROM public.records WHERE user_id = v_user)
       OR EXISTS (SELECT 1 FROM public.practices WHERE user_id = v_user)
       OR EXISTS (SELECT 1 FROM public.goals WHERE user_id = v_user)
       OR EXISTS (SELECT 1 FROM public.competitions WHERE user_id = v_user) THEN
      RAISE EXCEPTION 'mcp-demo-reset: v_initialize = true だが % には記録・練習・目標・大会が既にある (名前: %)。別の利用者のメールを書き間違えていないか確かめる。デモアカウントの 2 回目以降なら v_initialize を false にして流す。何も変更していない', v_email, v_current_name;
    END IF;
  ELSIF v_current_name IS DISTINCT FROM v_name THEN
    RAISE EXCEPTION 'mcp-demo-reset: % の名前が "%" で、デモアカウントの "%" ではない。メールを書き間違えていないか確かめる。作ったばかりのデモアカウントへの初回なら v_initialize を true にして流す。何も変更していない', v_email, v_current_name, v_name;
  END IF;

  -- 2. 個人の行を消す (user_id が対象ユーザーで team_id が NULL のものだけ)
  DELETE FROM public.goals WHERE user_id = v_user;
  DELETE FROM public.records WHERE user_id = v_user AND team_id IS NULL;
  DELETE FROM public.practices p
   WHERE p.user_id = v_user
     AND p.team_id IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.practice_logs pl WHERE pl.practice_id = p.id AND pl.user_id <> v_user
     );
  DELETE FROM public.competitions WHERE user_id = v_user AND team_id IS NULL;

  -- 3. プロフィール (オンボーディング済み・成人・無料プランのまま)
  UPDATE public.users
     SET name = v_name,
         gender = 0,
         birthday = v_birthday,
         bio = NULL,
         onboarding_completed = true
   WHERE id = v_user;

  -- 4. 大会 4 件 (短水路・長水路・短水路と、目標の期限になる今日より先の短水路)
  INSERT INTO public.competitions (id, user_id, created_by, title, date, end_date, place, pool_type, entry_status, note, created_at, updated_at)
  SELECT md5(v_user::text || ':c:' || c.n)::uuid, v_user, v_user, c.title, v_today - c.days_ago,
         CASE WHEN c.days_ago_end IS NULL THEN NULL ELSE v_today - c.days_ago_end END,
         c.place, c.pool_type, CASE WHEN c.days_ago < 0 THEN 'before' ELSE 'closed' END::public.entry_status_type, c.note,
         ((v_today - greatest(c.days_ago, 10)) + TIME '12:00') AT TIME ZONE 'Asia/Tokyo',
         ((v_today - greatest(c.days_ago, 10)) + TIME '12:00') AT TIME ZONE 'Asia/Tokyo'
    FROM (VALUES
      (1, 'デモ市民短水路記録会', 22, NULL::integer, 'デモ市民プール (25m)', 0::smallint, 'サンプルデータの大会 (短水路)'),
      (2, 'デモ県選手権 (長水路)', 97, 96, 'デモ県立総合プール (50m)', 1::smallint, 'サンプルデータの大会 (長水路・2 日間)'),
      (3, 'デモ春季短水路記録会', 214, NULL::integer, 'デモ市民プール (25m)', 0::smallint, 'サンプルデータの大会 (短水路)'),
      (4, 'デモ冬季短水路記録会', -45, NULL::integer, 'デモ市民プール (25m)', 0::smallint, 'サンプルデータの大会 (これから。目標の期限)')
    ) AS c(n, title, days_ago, days_ago_end, place, pool_type, note);

  -- 5. 記録 20 件 (styles.id: 2=50Fr 3=100Fr 4=200Fr 9=50Br 10=100Br 11=200Br 14=100Ba 17=50Fly 18=100Fly 21=200IM)
  --    time は秒 (小数第 2 位)。pool_type は大会の水路と同じ (0=短水路, 1=長水路)
  INSERT INTO public.records (id, user_id, competition_id, style_id, time, pool_type, note, created_at, updated_at)
  SELECT md5(v_user::text || ':r:' || r.n)::uuid, v_user, md5(v_user::text || ':c:' || r.comp)::uuid,
         r.style_id, r.time, c.pool_type, r.note,
         (c.date + TIME '12:00') AT TIME ZONE 'Asia/Tokyo',
         (c.date + TIME '12:00') AT TIME ZONE 'Asia/Tokyo'
    FROM (VALUES
      (1,  1, 2,  26.12, '予選'),
      (2,  1, 2,  25.84, '決勝'),
      (3,  1, 3,  56.78, NULL),
      (4,  1, 10, 73.42, NULL),
      (5,  1, 21, 141.35, NULL),
      (6,  1, 9,  32.95, NULL),
      (7,  1, 14, 63.20, NULL),
      (8,  2, 2,  26.90, NULL),
      (9,  2, 3,  58.31, NULL),
      (10, 2, 10, 75.88, NULL),
      (11, 2, 4,  127.44, NULL),
      (12, 2, 17, 29.77, NULL),
      (13, 2, 11, 161.10, NULL),
      (14, 3, 2,  26.71, '予選'),
      (15, 3, 2,  26.43, '決勝'),
      (16, 3, 3,  57.95, NULL),
      (17, 3, 10, 74.60, NULL),
      (18, 3, 9,  33.48, NULL),
      (19, 3, 21, 144.02, NULL),
      (20, 3, 18, 62.15, NULL)
    ) AS r(n, comp, style_id, time, note)
    JOIN public.competitions c ON c.id = md5(v_user::text || ':c:' || r.comp)::uuid;

  -- 6. ラップ (無料プランの上限は 1 記録あたり 3 件。ゴールと同じ距離のラップは数えない)
  INSERT INTO public.split_times (record_id, distance, split_time, created_at, updated_at)
  SELECT md5(v_user::text || ':r:' || s.rec)::uuid, s.distance, s.split_time, r.created_at, r.created_at
    FROM (VALUES
      (3,  50, 27.41), (3, 100, 56.78),
      (4,  50, 34.80), (4, 100, 73.42),
      (5,  50, 30.52), (5, 100, 66.08), (5, 150, 108.95), (5, 200, 141.35),
      (9,  50, 28.05), (9, 100, 58.31),
      (10, 50, 35.90), (10, 100, 75.88),
      (11, 50, 29.50), (11, 100, 61.02), (11, 150, 94.40), (11, 200, 127.44),
      (17, 50, 35.22), (17, 100, 74.60)
    ) AS s(rec, distance, split_time)
    JOIN public.records r ON r.id = md5(v_user::text || ':r:' || s.rec)::uuid;

  -- 7. 練習 7 件
  INSERT INTO public.practices (id, user_id, created_by, date, title, place, note, created_at, updated_at)
  SELECT md5(v_user::text || ':p:' || p.n)::uuid, v_user, v_user, v_today - p.days_ago, p.title, p.place, p.note,
         ((v_today - p.days_ago) + TIME '20:00') AT TIME ZONE 'Asia/Tokyo',
         ((v_today - p.days_ago) + TIME '20:00') AT TIME ZONE 'Asia/Tokyo'
    FROM (VALUES
      (1, 2,   '朝練 スピード',     'デモ市民プール', 'サンプルデータの練習'),
      (2, 6,   '持久練',            'デモ市民プール', 'サンプルデータの練習'),
      (3, 13,  '大会前の調整',      'デモ市民プール', 'サンプルデータの練習'),
      (4, 27,  'キック・プル中心',  'デモ市民プール', 'サンプルデータの練習'),
      (5, 48,  'IM 練習',           'デモ市民プール', 'サンプルデータの練習'),
      (6, 85,  '平泳ぎ強化',        'デモ市民プール', 'サンプルデータの練習'),
      (7, 140, '週末ペース走',      'デモ市民プール', 'サンプルデータの練習')
    ) AS p(n, days_ago, title, place, note);

  -- 8. 練習ログ (distance は 1 本の距離、circle はサークル秒。rep_count x set_count が 1 ログのタイムの件数で、18 件以下)
  INSERT INTO public.practice_logs (id, user_id, practice_id, style, swim_category, rep_count, set_count, distance, circle, note, created_at, updated_at)
  SELECT md5(v_user::text || ':l:' || l.n)::uuid, v_user, md5(v_user::text || ':p:' || l.practice)::uuid,
         l.style, l.swim_category::public.swim_category_enum, l.rep_count, l.set_count, l.distance, l.circle, l.note,
         p.created_at, p.created_at
    FROM (VALUES
      (1,  1, 'Fr',  'Swim', 4, 2, 50,  60,  'ダッシュ 全力'),
      (2,  1, 'Fr',  'Kick', 4, 1, 50,  90,  NULL),
      (3,  2, 'Fr',  'Swim', 4, 3, 100, 120, '持久'),
      (4,  2, 'Br',  'Swim', 4, 1, 100, 150, NULL),
      (5,  3, 'Fr',  'Swim', 6, 2, 50,  60,  'レースペース'),
      (6,  3, 'Fly', 'Swim', 4, 1, 50,  90,  NULL),
      (7,  4, 'Fr',  'Kick', 4, 2, 100, 150, 'キックボード'),
      (8,  4, 'Ba',  'Pull', 4, 2, 100, 120, NULL),
      (9,  5, 'IM',  'Swim', 4, 1, 200, 240, NULL),
      (10, 5, 'Br',  'Swim', 4, 2, 50,  75,  NULL),
      (11, 6, 'Br',  'Swim', 5, 3, 100, 150, '種目別'),
      (12, 6, 'Br',  'Pull', 4, 1, 50,  90,  NULL),
      (13, 7, 'Fr',  'Swim', 10, 1, 100, 120, 'ペース走'),
      (14, 7, 'Ba',  'Swim', 4, 1, 50,  60,  NULL)
    ) AS l(n, practice, style, swim_category, rep_count, set_count, distance, circle, note)
    JOIN public.practices p ON p.id = md5(v_user::text || ':p:' || l.practice)::uuid;

  -- 9. 練習タイム (ログごとの基準タイム + 本数・セットで決まるゆらぎ。秒、小数第 2 位。流すたびに同じ値)
  INSERT INTO public.practice_times (user_id, practice_log_id, rep_number, set_number, time, created_at, updated_at)
  SELECT v_user, pl.id, rep.n, st.n,
         round((b.base + ((rep.n * 3 + st.n * 5) % 4) * 0.15 + (rep.n - 1) * 0.10)::numeric, 2),
         pl.created_at, pl.created_at
    FROM (VALUES
      (1, 27.00), (2, 45.00), (3, 65.00), (4, 82.00), (5, 27.50), (6, 31.00), (7, 95.00),
      (8, 72.00), (9, 150.00), (10, 35.00), (11, 80.00), (12, 38.00), (13, 66.00), (14, 30.50)
    ) AS b(n, base)
    JOIN public.practice_logs pl ON pl.id = md5(v_user::text || ':l:' || b.n)::uuid
    CROSS JOIN LATERAL generate_series(1, pl.rep_count) AS rep(n)
    CROSS JOIN LATERAL generate_series(1, pl.set_count) AS st(n);

  -- 10. 目標 2 件 (今日より先の大会 4 に紐付ける。現在のベストは大会と同じ水路の自己ベスト)
  INSERT INTO public.goals (id, user_id, competition_id, style_id, target_time, status, created_at, updated_at)
  SELECT md5(v_user::text || ':g:' || g.n)::uuid, v_user, md5(v_user::text || ':c:4')::uuid, g.style_id, g.target_time, 'active',
         ((v_today - g.days_ago) + TIME '12:00') AT TIME ZONE 'Asia/Tokyo',
         ((v_today - g.days_ago) + TIME '12:00') AT TIME ZONE 'Asia/Tokyo'
    FROM (VALUES
      (1, 2,  25.50, 40),
      (2, 10, 72.00, 15)
    ) AS g(n, style_id, target_time, days_ago);

  -- 11. マイルストーン (アプリと同じ形。type = reps_time は練習タイム目標で、1 本 x 1 セットが「タイム目標」)
  --     達成率 = 達成数 / 全件 (目標 1 = 1/3、目標 2 = 1/2)
  INSERT INTO public.milestones (id, goal_id, title, type, params, deadline, status, achieved_at, created_at, updated_at)
  SELECT md5(v_user::text || ':m:' || m.n)::uuid, md5(v_user::text || ':g:' || m.goal)::uuid, m.title, m.type, m.params::jsonb,
         v_today + m.deadline_in, m.status, CASE WHEN m.status = 'achieved' THEN g.created_at + interval '10 days' END,
         g.created_at, g.created_at
    FROM (VALUES
      (1, 1, '50m × 1本: 26.00秒', 'reps_time',
        '{"distance": 50, "reps": 1, "sets": 1, "target_average_time": 26.0, "style": "Fr", "swim_category": "Swim", "circle": 0}', 14, 'achieved'),
      (2, 1, '50m × 6本 × 2セット: 平均 27.50秒', 'reps_time',
        '{"distance": 50, "reps": 6, "sets": 2, "target_average_time": 27.5, "style": "Fr", "swim_category": "Swim", "circle": 60}', 30, 'in_progress'),
      (3, 1, 'スタートとターンの確認', 'other', '{}', 40, 'not_started'),
      (4, 2, '100m × 1本: 75.00秒', 'reps_time',
        '{"distance": 100, "reps": 1, "sets": 1, "target_average_time": 75.0, "style": "Br", "swim_category": "Swim", "circle": 0}', 14, 'achieved'),
      (5, 2, '100m × 5本 × 3セット: 平均 78.00秒', 'reps_time',
        '{"distance": 100, "reps": 5, "sets": 3, "target_average_time": 78.0, "style": "Br", "swim_category": "Swim", "circle": 150}', 35, 'not_started')
    ) AS m(n, goal, title, type, params, deadline_in, status)
    JOIN public.goals g ON g.id = md5(v_user::text || ':g:' || m.goal)::uuid;

  RAISE NOTICE 'mcp-demo-reset: % (id=%) のサンプルデータを入れ直した', v_email, v_user;
END
$demo$;
